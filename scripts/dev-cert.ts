import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * TLS key pair for the local Proxmox stand-ins.
 *
 * Reads `key.pem` and `cert.pem` from `MOCK_PROXMOX_CERT_DIR` when that is set.
 * Otherwise it creates a throwaway self-signed pair with the `openssl` CLI.
 */
export function loadDevCert(): { key: Buffer; cert: Buffer } {
  const configured = process.env.MOCK_PROXMOX_CERT_DIR;
  const dir = configured ?? fs.mkdtempSync(path.join(os.tmpdir(), "infra-dashboard-cert-"));
  const keyFile = path.join(dir, "key.pem");
  const certFile = path.join(dir, "cert.pem");
  try {
    if (!configured) {
      execFileSync(
        "openssl",
        [
          "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30",
          "-subj", "/CN=localhost", "-keyout", keyFile, "-out", certFile,
        ],
        { stdio: "pipe" },
      );
    }
    return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
  } finally {
    if (!configured) fs.rmSync(dir, { recursive: true, force: true });
  }
}
