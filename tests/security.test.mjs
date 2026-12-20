import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import https from "node:https";
import { WebSocket } from "ws";

test("Local HTTPS and access policies", { timeout: 20000 }, async (t) => {
  const port = 18444;
  const host = "127.0.0.1:" + port;
  const origin = "https://" + host;
  const server = spawn(process.execPath, ["server/index.mjs"], {
    env: { ...process.env, DROPGO_IP: "127.0.0.1", PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => server.kill());
  const [announcement] = await once(server.stdout, "data");
  assert.doesNotMatch(announcement.toString(), /certificate|SHA-256/i);
  const fingerprint = execFileSync(
    process.execPath,
    ["server/index.mjs", "--fingerprint"],
    { env: { ...process.env, DROPGO_IP: "127.0.0.1" }, encoding: "utf8" },
  )
    .trim()
    .split(" ")[1];
  function request(path, method = "GET") {
    return new Promise((resolve, reject) => {
      const req = https.request(
        origin + path,
        { method, agent: false, rejectUnauthorized: false },
        (res) => {
          const actual = res.socket.getPeerCertificate().fingerprint256;
          res.resume();
          res.on("end", () =>
            resolve({ status: res.statusCode, headers: res.headers, actual }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    });
  }
  const index = await request("/");
  assert.equal(index.actual, fingerprint);
  assert.equal(index.status, 200);
  assert.equal(
    (await request("/orbit.js")).headers["content-type"],
    "text/javascript",
  );
  assert.equal((await request("/logo.svg")).status, 200);
  assert.equal(index.headers["x-content-type-options"], "nosniff");
  assert.equal(index.headers["referrer-policy"], "no-referrer");
  assert.match(
    index.headers["content-security-policy"],
    /frame-ancestors 'none'/,
  );
  assert.equal((await request("/", "POST")).status, 405);
  for (const path of [
    "/server/index.mjs",
    "/package.json",
    "/tests/transfer.mjs",
  ])
    assert.equal((await request(path)).status, 404);
  const wrongOrigin = new WebSocket("wss://" + host + "/ws", {
    origin: "https://example.invalid",
    rejectUnauthorized: false,
  });
  t.after(() => wrongOrigin.terminate());
  await assert.rejects(once(wrongOrigin, "open"));
  const guest = new WebSocket("wss://" + host + "/ws", {
    origin,
    rejectUnauthorized: false,
  });
  t.after(() => guest.terminate());
  await once(guest, "open");
  guest.send(JSON.stringify({ type: "login", name: "Computer" }));
  const [raw] = await once(guest, "message");
  assert.equal(JSON.parse(raw).admin, false);
  guest.send(Buffer.from([0]));
  const [code] = await once(guest, "close");
  assert.equal(code, 1003);
});
import { verifyInstance } from "../server/instance.mjs";
import selfsigned from "selfsigned";
import { X509Certificate } from "node:crypto";

test("Startup with different network certificates", async (t) => {
  async function generate() {
    const pair = await selfsigned.generate(
      [{ name: "commonName", value: "DropGo" }],
      {
        keySize: 2048,
        algorithm: "sha256",
        extensions: [
          { name: "subjectAltName", altNames: [{ type: 7, ip: "127.0.0.1" }] },
        ],
      },
    );
    return {
      cert: pair.cert,
      key: pair.private,
      pin: new X509Certificate(pair.cert).fingerprint256,
    };
  }
  const first = await generate(),
    second = await generate();
  const page = Buffer.from("DropGo");
  const server = https.createServer(second, (_, res) => res.end(page));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const local = "127.0.0.1:" + server.address().port;
  const saved = new Map([[first.pin, first]]);
  await assert.rejects(
    verifyInstance(local, saved, page),
    /Unknown certificate/,
  );
  saved.set(second.pin, second);
  assert.equal((await verifyInstance(local, saved, page)).pin, second.pin);
  await assert.rejects(
    verifyInstance(local, saved, Buffer.from("Another page")),
  );
});

test("Online discovery rejects invalid requests before cache access", async () => {
  const { default: api } = await import("../api/nearby.js");
  const headers = {
    host: "example.test",
    origin: "https://example.test",
    "content-type": "application/json",
    "x-vercel-forwarded-for": "192.0.2.1",
  };
  const publicKey = Buffer.from(
    await crypto.subtle.exportKey(
      "raw",
      (
        await crypto.subtle.generateKey(
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveKey"],
        )
      ).publicKey,
    ),
  ).toString("base64");
  async function check(expected, overrides) {
    let code;
    await api(
      {
        method: "POST",
        headers,
        body: { secret: crypto.randomUUID(), publicKey },
        ...overrides,
      },
      {
        setHeader(k, v) {
          assert.equal(v, "private, no-store");
        },
        status(n) {
          code = n;
          return this;
        },
        end() {},
      },
    );
    assert.equal(code, expected);
  }
  await check(400, {
    body: { secret: crypto.randomUUID(), publicKey: "invalid" },
  });
  await check(405, { method: "GET" });
  await check(403, { headers: { ...headers, origin: "https://other.test" } });
  await check(403, { headers: { ...headers, "x-vercel-forwarded-for": "" } });
  await check(413, {
    body: { secret: crypto.randomUUID(), publicKey, data: "é".repeat(11000) },
  });
  await check(400, {
    body: { secret: crypto.randomUUID(), publicKey, unexpected: true },
  });
  await check(400, {
    body: { secret: crypto.randomUUID(), publicKey, connected: ["invalid"] },
  });
});
