import assert from "node:assert/strict";
import test from "node:test";
import { parseEndpoint } from "../src/modules/proxmox/endpoint";
import { proxmoxModule } from "../src/modules/proxmox";

const cases: Array<[host: unknown, port: unknown, expected: string]> = [
  ["pve.example.com", 8006, "pve.example.com 8006"],
  ["pve.example.com", "", "pve.example.com 8006"],
  ["pve.example.com:8443", 8006, "pve.example.com 8443"],
  ["pve.example.com:8443", 8443, "pve.example.com 8443"],
  ["https://PVE.example.com:8006/", 8006, "pve.example.com 8006"],
  ["192.0.2.10:8007", undefined, "192.0.2.10 8007"],
  ["2001:db8::1", 8006, "2001:db8::1 8006"],
  ["[2001:db8::1]:8007", 8006, "2001:db8::1 8007"],
  // Refused, with the field that needs attention.
  ["pve.example.com:8443", 9000, "host"],
  ["pve.example.com:", 8006, "host"],
  ["pve.example.com:99999", 8006, "host"],
  ["pve.example.com:80a", 8006, "host"],
  ["pve.example.com/api2", 8006, "host"],
  ["root@pve.example.com", 8006, "host"],
  ["pve example", 8006, "host"],
  ["-pve", 8006, "host"],
  ["192.0.2", 8006, "host"],
  ["192.0.2.300", 8006, "host"],
  ["[::zz]", 8006, "host"],
  ["", 8006, "host"],
  ["pve", 0, "port"],
  ["pve", 80.5, "port"],
  ["pve", "abc", "port"],
];

for (const [host, port, expected] of cases) {
  test(`host ${JSON.stringify(host)} with port ${JSON.stringify(port)}`, () => {
    const result = parseEndpoint(host, port);
    assert.equal(result.ok ? `${result.host} ${result.port}` : result.field, expected);
  });
}

test("a port in the host field is stored as the port", () => {
  const credentials = { username: "monitor@pve", tokenId: "t", tokenSecret: "s" };
  const result = proxmoxModule.validateConfig({
    config: { host: "https://pve.example.com:8443", port: 8006 },
    credentials,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.config, { host: "pve.example.com", port: 8443 });
  const bad = proxmoxModule.validateConfig({ config: { host: "a/b" }, credentials });
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.errors ?? {}), ["host"]);
});

test("only a different destination or weaker TLS redirects the secrets", () => {
  const redirects = proxmoxModule.redirectsSecrets!;
  const saved = { host: "pve.example.com", port: 8006, insecureTls: false };
  assert.equal(redirects(saved, { ...saved, realm: "pve" }), false);
  assert.equal(redirects(saved, { ...saved, host: "https://PVE.example.com:8006" }), false);
  assert.equal(redirects({ ...saved, insecureTls: true }, saved), false);
  assert.equal(redirects(saved, { ...saved, host: "evil.example" }), true);
  assert.equal(redirects(saved, { ...saved, port: 8443 }), true);
  assert.equal(redirects(saved, { ...saved, insecureTls: true }), true);
});
