import "server-only";
import net from "node:net";
import tls from "node:tls";

/**
 * Minimal SMTP client.
 *
 * Implements just enough of RFC 5321 to deliver a plain-text alert: EHLO,
 * optional STARTTLS, optional AUTH LOGIN, MAIL FROM / RCPT TO / DATA. Written
 * against the standard library to avoid a dependency for one feature.
 */

export interface SendMailOptions {
  host: string;
  port: number;
  security: "starttls" | "tls" | "none";
  from: string;
  recipients: string[];
  subject: string;
  body: string;
  username?: string;
  password?: string;
}

/** Applies to connecting and to every silent gap in the conversation. */
const TIMEOUT_MS = 15_000;

interface SmtpResponse {
  code: number;
  text: string;
}

class SmtpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "SmtpError";
  }
}

/** Encode a header value to pure ASCII so it can never inject new headers. */
export function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

/** Dot-stuff the body per RFC 5321 section 4.5.2. */
function dotStuff(body: string): string {
  const normalized = body.replace(/\r?\n/g, "\r\n");
  return normalized.replace(/^\./gm, "..");
}

/** An address with a line break or bracket could smuggle in further SMTP commands. */
function assertAddress(address: string): void {
  if (/[\r\n<>]/.test(address)) {
    throw new SmtpError(`Invalid email address: ${address.replace(/[\r\n]+/g, " ")}`);
  }
}

/** SNI must carry a DNS name; IP literals are not allowed there. */
function serverName(host: string): string | undefined {
  return net.isIP(host) ? undefined : host;
}

export async function sendMail(options: SendMailOptions): Promise<void> {
  [options.from, ...options.recipients].forEach(assertAddress);
  const socket = await connect(options);
  try {
    const client = new SmtpClient(socket);

    const banner = await client.read();
    if (banner.code !== 220) throw new SmtpError(`Server greeting failed: ${banner.text}`, banner.code);

    let capabilities = await client.command("EHLO infra-dashboard");

    if (options.security === "starttls") {
      if (!/STARTTLS/i.test(capabilities.text)) {
        throw new SmtpError("Server does not advertise STARTTLS.", capabilities.code);
      }
      const started = await client.command("STARTTLS");
      if (started.code !== 220) throw new SmtpError(`STARTTLS refused: ${started.text}`, started.code);
      await client.upgrade(options.host);
      capabilities = await client.command("EHLO infra-dashboard");
    }

    if (options.username && options.password) {
      if (!/AUTH/i.test(capabilities.text)) {
        throw new SmtpError("Server does not advertise AUTH.", capabilities.code);
      }
      const user = Buffer.from(options.username, "utf8").toString("base64");
      const pass = Buffer.from(options.password, "utf8").toString("base64");
      const authStart = await client.command("AUTH LOGIN");
      if (authStart.code !== 334) throw new SmtpError(`AUTH LOGIN refused: ${authStart.text}`, authStart.code);
      const userStep = await client.command(user);
      if (userStep.code !== 334) throw new SmtpError(`Username rejected: ${userStep.text}`, userStep.code);
      const passStep = await client.command(pass);
      if (passStep.code !== 235) throw new SmtpError(`Authentication failed: ${passStep.text}`, passStep.code);
    }

    const mailFrom = await client.command(`MAIL FROM:<${options.from}>`);
    if (mailFrom.code !== 250) throw new SmtpError(`MAIL FROM rejected: ${mailFrom.text}`, mailFrom.code);

    for (const recipient of options.recipients) {
      const rcpt = await client.command(`RCPT TO:<${recipient}>`);
      if (rcpt.code !== 250 && rcpt.code !== 251) {
        throw new SmtpError(`Recipient ${recipient} rejected: ${rcpt.text}`, rcpt.code);
      }
    }

    const data = await client.command("DATA");
    if (data.code !== 354) throw new SmtpError(`DATA refused: ${data.text}`, data.code);

    const message = [
      `From: ${encodeHeader(options.from)}`,
      `To: ${options.recipients.map(encodeHeader).join(", ")}`,
      `Subject: ${encodeHeader(options.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="utf-8"',
      "Content-Transfer-Encoding: 8bit",
      "",
      dotStuff(options.body),
      "",
    ].join("\r\n");

    const done = await client.writeRaw(`${message}\r\n.\r\n`);
    if (done.code !== 250) throw new SmtpError(`Message rejected: ${done.text}`, done.code);

    await client.command("QUIT").catch(() => undefined);
  } finally {
    socket.destroy();
  }
}

function connect(options: SendMailOptions): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      reject(new SmtpError(`Could not connect to ${options.host}:${options.port} — ${err.message}`));
    };

    if (options.security === "tls") {
      const socket = tls.connect(
        {
          host: options.host,
          port: options.port,
          servername: serverName(options.host),
          rejectUnauthorized: true,
          timeout: TIMEOUT_MS,
        },
        () => resolve(socket),
      );
      socket.once("error", onError);
      socket.once("timeout", () => onError(new Error("connection timed out")));
      return;
    }

    const socket = net.connect(
      { host: options.host, port: options.port, timeout: TIMEOUT_MS },
      () => resolve(socket),
    );
    socket.once("error", onError);
    socket.once("timeout", () => onError(new Error("connection timed out")));
  });
}

/**
 * Line-oriented SMTP conversation helper. Reads one response at a time,
 * joining multi-line replies that use `250-` continuation syntax.
 */
class SmtpClient {
  private buffer = "";
  /** Lines received before anything asked for them; one chunk often holds several. */
  private lines: string[] = [];
  private waiter: { resolve: (line: string) => void; reject: (err: Error) => void } | null = null;
  private failure: Error | null = null;
  private socket: net.Socket | tls.TLSSocket;

  constructor(socket: net.Socket) {
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: net.Socket | tls.TLSSocket) {
    socket.setEncoding("utf8");
    socket.setTimeout(TIMEOUT_MS);
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, index).replace(/\r$/, "");
        this.buffer = this.buffer.slice(index + 1);
        const waiter = this.waiter;
        this.waiter = null;
        if (waiter) waiter.resolve(line);
        else this.lines.push(line);
      }
    });
    socket.on("error", (err) => this.fail(`Connection failed: ${err.message}`));
    socket.on("timeout", () => this.fail("The server stopped responding."));
    socket.on("close", () => this.fail("The server closed the connection."));
  }

  /** Reject the pending read, and every later one, so a dead connection cannot hang. */
  private fail(message: string) {
    this.failure ??= new SmtpError(message);
    const waiter = this.waiter;
    this.waiter = null;
    waiter?.reject(this.failure);
  }

  private nextLine(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  /** Read a full (possibly multi-line) response. */
  async read(): Promise<SmtpResponse> {
    const first = await this.nextLine();
    const match = /^(\d{3})([ -])(.*)$/.exec(first);
    if (!match) throw new SmtpError(`Unparseable SMTP response: ${first}`);
    const code = Number.parseInt(match[1], 10);
    const lines = [match[3]];
    // `250-` means more lines follow; `250 ` terminates the reply.
    while (match[2] === "-") {
      const next = await this.nextLine();
      const nextMatch = /^(\d{3})([ -])(.*)$/.exec(next);
      if (!nextMatch) break;
      lines.push(nextMatch[3]);
      if (nextMatch[2] === " ") break;
    }
    return { code, text: lines.join("\n") };
  }

  async writeRaw(text: string): Promise<SmtpResponse> {
    this.socket.write(text);
    return this.read();
  }

  async command(line: string): Promise<SmtpResponse> {
    return this.writeRaw(`${line}\r\n`);
  }

  /** Upgrade a plaintext connection to TLS after STARTTLS. */
  upgrade(host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const plain = this.socket;
      plain.removeAllListeners("data");
      plain.removeAllListeners("timeout");
      plain.setTimeout(0);
      // Anything sent in plaintext after the STARTTLS reply is untrusted.
      this.buffer = "";
      this.lines = [];
      const secured = tls.connect(
        { socket: plain, host, servername: serverName(host), rejectUnauthorized: true },
        () => {
          this.socket = secured;
          this.attach(secured);
          resolve();
        },
      );
      const abort = (reason: string) => {
        secured.destroy();
        reject(new SmtpError(`TLS negotiation failed: ${reason}`));
      };
      secured.setTimeout(TIMEOUT_MS, () => abort("timed out"));
      secured.once("error", (err) => abort(err.message));
      secured.once("close", () => abort("connection closed"));
    });
  }
}
