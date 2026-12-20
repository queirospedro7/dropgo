import { homedir } from "node:os";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import selfsigned from "selfsigned";
import { isIPv4 } from "node:net";
import { ip } from "./network.mjs";
const dir = join(homedir(), ".lume");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const keyfile = join(dir, ip + ".json");
let tls;
try {
  const { key, cert } = JSON.parse(readFileSync(keyfile));
  const certificate = new X509Certificate(cert);
  if (
    !certificate.checkPrivateKey(createPrivateKey(key)) ||
    !certificate.checkIP(ip)
  )
    throw Error("Invalid certificate");
  tls = { key, cert };
  if (Date.parse(new X509Certificate(tls.cert).validTo) < Date.now() + 86400000)
    tls = null;
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
if (!tls) {
  const p = await selfsigned.generate(
    [{ name: "commonName", value: "DropGo" }],
    {
      keySize: 2048,
      algorithm: "sha256",
      notAfterDate: new Date(Date.now() + 300 * 86400000),
      extensions: [
        { name: "basicConstraints", cA: false },
        {
          name: "subjectAltName",
          altNames: [...new Set([ip, "127.0.0.1"])].map((ip) => ({
            type: 7,
            ip,
          })),
        },
      ],
    },
  );
  tls = { key: p.private, cert: p.cert };
  writeFileSync(keyfile, JSON.stringify(tls), { mode: 0o600 });
}
const fingerprint = new X509Certificate(tls.cert).fingerprint256;
// An existing listener may have started on a different network interface.
function savedCertificates() {
  const saved = new Map();
  for (const name of readdirSync(dir)) {
    const address = name.slice(0, -5);
    if (!name.endsWith(".json") || !isIPv4(address)) continue;
    try {
      const { key, cert } = JSON.parse(readFileSync(join(dir, name), "utf8"));
      const certificate = new X509Certificate(cert);
      if (
        certificate.checkIP(address) &&
        certificate.checkIP("127.0.0.1") &&
        certificate.checkPrivateKey(createPrivateKey(key))
      )
        saved.set(certificate.fingerprint256, { address, cert });
    } catch {
      /* Ignore invalid or incomplete profiles. */
    }
  }
  return saved;
}
export { tls, fingerprint, savedCertificates };
