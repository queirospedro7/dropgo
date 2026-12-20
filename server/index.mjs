import { verifyInstance } from "./instance.mjs";
import https from "node:https";
import { randomBytes, randomInt } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import QR from "qrcode";
import { localIPs, allowed, port, ip, local, url } from "./network.mjs";
import { tls, fingerprint, savedCertificates } from "./tls.mjs";
import { files } from "./assets.mjs";
const token = () => randomBytes(24).toString("hex");
const admin = token(),
  peers = new Map();
const qr = await QR.toDataURL(url, { margin: 2, width: 320 });
function deviceName(value) {
  return typeof value === "string"
    ? value
        .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, "")
        .trim()
        .slice(0, 30)
    : "";
}

const animals =
  "Lynx Wolf Falcon Cat Penguin Tiger Bear Panda Toucan Raven Lion Dolphin Finch Rabbit Deer Bull".split(
    " ",
  );
const colours =
  "Blue Green White Black Purple Golden Silver Red Grey Amber".split(" ");
function uniqueName(preferred, owner) {
  const key = (name) => name.normalize("NFC").toLocaleLowerCase("en-US");
  const used = new Set(
    [...peers.values()].filter((p) => p !== owner).map((p) => key(p.name)),
  );
  const wanted = deviceName(preferred);
  if (wanted && !used.has(key(wanted))) return wanted;
  const options = animals
    .flatMap((animal) => colours.map((colour) => colour + " " + animal))
    .filter((name) => name !== owner?.name && !used.has(key(name)));
  return options[randomInt(options.length)];
}
function send(p, data) {
  if (p.bufferedAmount > 512 * 1024) return p.terminate();
  if (p.readyState === 1) p.send(JSON.stringify(data));
}
function list() {
  for (const p of peers.values())
    send(p, {
      type: "list",
      peers: [...peers.values()].map(({ id, name, mobile, key }) => ({
        id,
        name,
        mobile,
        key,
      })),
    });
}
const wss = new WebSocketServer({ noServer: true, maxPayload: 32768 });
wss.on("connection", (p, r) => {
  const addr = r.socket.remoteAddress;
  let budget = 60;
  p.alive = true;
  p.on("pong", () => (p.alive = true));
  p.on("error", () => p.terminate());
  p.on("close", () => {
    if (peers.delete(p.id)) {
      list();
    }
  });
  p.refill = () => (budget = 60);
  p.on("message", (raw, binary) => {
    if (binary || p.readyState !== 1) return p.close(1003);
    try {
      if (--budget < 0) return p.close(1008);
      const m = JSON.parse(raw);
      if (!m || typeof m.type !== "string") return p.close(1008);
      if (!p.id) {
        p.admin =
          addr === "127.0.0.1" && r.headers.host === local && m.code === admin;
        if (m.type !== "login") return p.close(1008);
        p.id = token();
        p.mobile = !!m.mobile;
        p.key =
          typeof m.key === "string" && /^[a-f0-9]{64}$/.test(m.key)
            ? m.key
            : null;
        p.name = uniqueName(m.name);
        peers.set(p.id, p);
        send(p, {
          type: "welcome",
          id: p.id,
          admin: p.admin,
          url,
          fingerprint,
        });
        list();
        return;
      }
      if (m.type === "address") send(p, { type: "address", qr });
      if (m.type === "kick" && p.admin && m.id !== p.id)
        peers.get(m.id)?.close(4001);
      if (m.type === "rename" && deviceName(m.name)) {
        p.name = uniqueName(m.name, p);
        list();
      }
      if (m.type === "randomName") {
        p.name = uniqueName(null, p);
        list();
      }
      if (m.type === "signal") {
        const to = peers.get(m.to);
        if (
          !to ||
          to === p ||
          typeof m.session !== "string" ||
          !/^[a-f0-9-]{36}$/.test(m.session) ||
          !["offer", "answer"].includes(m.kind) ||
          typeof m.sdp !== "string" ||
          !/^m=application /m.test(m.sdp) ||
          /^m=(?!application )/im.test(m.sdp) ||
          /^a=candidate:.*\btyp relay\b/im.test(m.sdp)
        )
          return;
        send(to, {
          type: "signal",
          from: p.id,
          session: m.session,
          kind: m.kind,
          sdp: m.sdp,
        });
      }
    } catch {
      p.close();
    }
  });
});
setInterval(() => {
  for (const p of wss.clients) {
    if (!p.id || !p.alive) p.terminate();
    else {
      p.refill();
      p.alive = false;
      p.ping();
    }
  }
}, 15000);
function serve(req, res) {
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), display-capture=()",
  );
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; form-action 'none'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  );
  const fail = () => res.writeHead(404).end();
  if (!allowed.check(req.socket.remoteAddress)) return res.writeHead(403).end();
  if (req.method !== "GET") return res.writeHead(405, { Allow: "GET" }).end();
  if (req.url === "/favicon.ico") return res.writeHead(204).end();
  if (req.headers.host !== req.socket.localAddress + ":" + port) return fail();
  const f = files.get(req.url);
  if (f && req.method === "GET")
    return res.writeHead(200, { "Content-Type": f[1] }).end(f[0]);
  return fail();
}
for (const address of new Set(["127.0.0.1", ip])) {
  const server = https.createServer(
    {
      ...tls,
      minVersion: "TLSv1.2",
      requestTimeout: 15000,
      headersTimeout: 10000,
      handshakeTimeout: 10000,
    },
    serve,
  );
  server.maxConnections = 160;
  server.setTimeout(30000);
  server.on("upgrade", (r, s, h) => {
    if (
      !allowed.check(s.remoteAddress) ||
      r.url !== "/ws" ||
      r.headers.host !== address + ":" + port ||
      r.headers.origin !== "https://" + r.headers.host ||
      wss.clients.size >= 40
    )
      return s.destroy();
    wss.handleUpgrade(r, s, h, (p) => wss.emit("connection", p, r));
  });
  server.listen(port, address);
  try {
    await once(server, "listening");
  } catch (e) {
    if (e.code !== "EADDRINUSE") throw e;
    if (address !== "127.0.0.1" || !process.argv.includes("--open")) {
      console.error("Port " + port + " is already in use at " + address + ".");
      process.exit(1);
    }
    try {
      const saved = savedCertificates();
      const { profile, pin } = await verifyInstance(
        local,
        saved,
        files.get("/")[0],
      );
      const online = localIPs.has(profile.address);
      const target = online
        ? "https://" + profile.address + ":" + port
        : "https://" + local;
      if (!online)
        console.warn(
          "Network changed. Restart the server to share on the new network.",
        );
      console.log(
        "DropGo is already running. Use Copy link to invite devices.\nCertificate SHA-256 " +
          pin,
      );
      const child = spawn("explorer.exe", [target], {
        stdio: "ignore",
        detached: true,
      });
      await once(child, "spawn");
      child.unref();
      process.exit(0);
    } catch {
      console.error(
        "Port " +
          port +
          " is busy. DropGo could not verify the certificate and page. Close the other service or set a different PORT.",
      );
      process.exit(1);
    }
  }
}
const start = "https://" + local + "/#" + admin;
console.log(
  process.argv.includes("--open")
    ? "DropGo is running. Use Copy link to invite devices.\nCertificate SHA-256 " +
        fingerprint
    : "DropGo • " +
        url +
        "\nSHA-256 " +
        fingerprint +
        "\nOpen on this PC " +
        start,
);
if (process.argv.includes("--open"))
  spawn("explorer.exe", [start], { stdio: "ignore" })
    .on("error", () => console.warn("Open on this PC " + start))
    .unref();
