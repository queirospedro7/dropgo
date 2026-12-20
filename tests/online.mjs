import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:https";
import { chromium, devices } from "playwright";

import { getCache } from "@vercel/functions";
import { createHash } from "node:crypto";
import api from "../api/nearby.js";
import { tls } from "../server/tls.mjs";
import { files } from "../server/assets.mjs";
const headers = JSON.parse(readFileSync("vercel.json", "utf8")).headers[0]
  .headers;
const server = createServer(tls, async (req, res) => {
  for (const { key, value } of headers) res.setHeader(key, value);
  if (req.url === "/api/nearby") {
    let text = "";
    for await (const chunk of req) text += chunk;
    req.body = JSON.parse(text);
    assert.ok(!text.includes("192.168.31.42"));
    req.headers["x-vercel-forwarded-for"] =
      req.headers["x-test-ip"] || "192.0.2.1";
    req.headers["x-vercel-ip-country"] = "PT";
    req.headers["x-vercel-ip-country-region"] = "11";
    res.status = (n) => {
      res.statusCode = n;
      return res;
    };
    res.json = (data) => res.end(JSON.stringify(data));
    return api(req, res);
  }
  const type = ["/nearby.js", "/invite-qr.js"].includes(req.url)
    ? "application/javascript"
    : files.get(req.url)?.[1];
  if (!type) return res.writeHead(404).end();
  res.setHeader("Content-Type", type);
  res.end(readFileSync("dist" + (req.url === "/" ? "/index.html" : req.url)));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "https://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
  channel: "msedge",
});
const errors = [];
async function page(ip, profile, link = url) {
  const p = await browser.newPage({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { "x-test-ip": ip },
    viewport: { width: 1366, height: 840 },
    ...(profile ? { ...devices[profile], deviceScaleFactor: 1 } : {}),
  });
  p.setDefaultTimeout(25000);
  p.on("pageerror", (error) => errors.push(error.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  await p.addInitScript(() => {
    window.showSaveFilePicker = undefined;
  });
  if (profile === "iPhone 13")
    await p.addInitScript(() => {
      // Simulate a mobile browser exposing numeric addresses instead of mDNS.
      const proto = RTCPeerConnection.prototype;
      const get = Object.getOwnPropertyDescriptor(
        proto,
        "localDescription",
      ).get;
      Object.defineProperty(proto, "localDescription", {
        get() {
          const d = get.call(this);
          if (!d) return d;
          return {
            type: d.type,
            sdp: d.sdp
              .replace(/[a-z0-9-]+\.local\.?/gi, "192.168.31.42")
              .replace(/^c=IN IP4 .*$/gm, "c=IN IP4 192.168.31.42"),
          };
        },
      });
    });
  await p.goto(link);
  await p.waitForSelector("#mine .card");
  return p;
}
try {
  const a = await page("192.0.2.1");
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  assert.ok(await a.isHidden("#address"));
  assert.ok(await a.isHidden("#hotspot"));
  await a.click("#settings");
  await a.click(".copyButton");
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), url);
  assert.ok(!(await a.innerText("body")).includes(url));
  await a.click("#close");
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(1400);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/home.png" });
    await a.setViewportSize({ width: 390, height: 844 });
    await a.waitForTimeout(600);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/phone.png" });
    await a.setViewportSize({ width: 1366, height: 840 });
  }
  await a.hover("#pick");
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(500);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/arrow.png" });
  }
  assert.equal(await a.innerText("#home"), "DropGo");
  const arrowPicker = a.waitForEvent("filechooser");
  await a.click("#pick i");
  await (await arrowPicker).setFiles([]);

  await a.click("#dropSurface", { position: { x: 400, y: 165 } });
  assert.ok(await a.isDisabled("#sendFiles"));
  const picker = a.waitForEvent("filechooser");
  await a.click("#addFiles");
  await (
    await picker
  ).setFiles({
    name: "Notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("one"),
  });
  await a.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["two"], "Budget.csv"));
    document
      .querySelector("#addFiles")
      .dispatchEvent(
        new DragEvent("drop", { bubbles: true, dataTransfer: dt }),
      );
  });
  assert.equal(await a.locator(".fileLine").count(), 2);
  await a.click("#close");
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(500);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/draft.png" });
  }
  await a.click("#draft");
  assert.equal(await a.locator(".fileLine").count(), 2);
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(500);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/files.png" });
  }
  await a.click(".fileLine button >> nth=0");
  assert.equal(await a.locator(".fileLine").count(), 1);
  await a.click(".clearFiles");
  await a.click("#close");
  assert.ok(await a.isHidden("#draft"));
  await a.click("#home");
  await a.waitForFunction(() => scrollY === 0);
  if (process.env.DROPGO_PREVIEWS) {
    await a.click("#theme");
    await a.mouse.move(870, 653);
    await a.waitForTimeout(600);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/dark.png" });
    await a.click("#theme");
  }
  const other = await page("192.0.2.2");
  const b = await page("192.0.2.1", "iPhone 13");
  await a.waitForSelector("#devices .card");
  await b.waitForSelector("#devices .card");
  assert.ok(
    await b.evaluate(() =>
      [...ws.links.values()].some((link) => link.peer && !link.hasHost),
    ),
  );
  console.log("Connected with one device advertising no mDNS candidates");
  assert.equal(await other.locator("#devices .card").count(), 0);
  console.log("Verified local peers and separate network isolation");
  const cache = getCache({ namespace: "dropgo-v1" });
  const key = createHash("sha256")
    .update(new URL(url).host + "/192.0.2.1")
    .digest("hex")
    .slice(0, 32);
  assert.ok(await cache.get(key));
  await cache.delete(key);
  await a.waitForTimeout(4300);
  assert.equal(await a.locator("#devices .card").count(), 1);
  assert.ok(await cache.get(key));
  console.log("Clipboard privacy and cache eviction recovery OK");
  const c = await page("192.0.2.1", "Pixel 7");
  await a.waitForSelector("#devices .card:nth-child(2)");
  await a.click("#home");
  await a.waitForFunction(() => window.scrollY === 0);
  await a.evaluate(() =>
    window.scrollTo(0, document.querySelector("#stage").offsetTop / 2),
  );
  await a.waitForFunction(() => {
    const t = Number(
      getComputedStyle(document.querySelector("#radar")).getPropertyValue(
        "--inset",
      ),
    );
    return t > 0.45 && t < 0.55;
  });
  await a.mouse.wheel(0, 1200);
  await a.waitForSelector('#expand[aria-expanded="true"]');
  await a.waitForFunction(
    () =>
      document.querySelector("#stage").getBoundingClientRect().top <=
      innerHeight * 0.18,
  );
  await a.waitForFunction(
    () =>
      Math.abs(document.querySelector("#stage").getBoundingClientRect().top) <
      1,
  );
  await a.waitForFunction(
    () =>
      getComputedStyle(document.querySelector("#radar")).getPropertyValue(
        "--inset",
      ) === "0",
  );
  await a.waitForFunction(
    () => document.querySelector("#radar").getBoundingClientRect().top === 0,
  );
  await a.mouse.move(1, 1);
  await a.waitForTimeout(500);
  if (process.env.DROPGO_PREVIEWS)
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/devices.png" });
  await b.setViewportSize({ width: 390, height: 844 });
  await b.tap("#expand");
  await b.waitForFunction(
    () =>
      Math.abs(document.querySelector("#stage").getBoundingClientRect().top) <
      1,
  );
  assert.ok(
    await b.evaluate(() => {
      const box = document.querySelector("#radar").getBoundingClientRect();
      const mine = document
        .querySelector("#mine .device")
        .getBoundingClientRect();
      return (
        Math.abs(mine.y + mine.height / 2 - box.y - box.height * 0.46) < 1 &&
        Math.abs(box.height - innerHeight) < 1 &&
        box.width === innerWidth &&
        document.documentElement.scrollWidth <= innerWidth
      );
    }),
  );
  await b.mouse.move(1, 1);
  await b.waitForTimeout(500);
  if (process.env.DROPGO_PREVIEWS)
    await b.screenshot({
      path: process.env.DROPGO_PREVIEWS + "/mobile-orbit.png",
    });
  await b.tap("#expand");
  await b.waitForFunction(() => scrollY === 0);
  console.log("Orbit alignment, expansion and collapse OK");
  const target = await a.locator("#devices .card").first().boundingBox();
  await a.mouse.click(
    target.x + target.width / 2,
    target.y + target.height / 2,
  );
  await a.waitForSelector("#recipients [aria-pressed=true]");
  assert.equal(await a.locator("#recipients [aria-pressed=true]").count(), 1);
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(500);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/compose.png" });
  }
  await a.click("#close");
  await a.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["Shared directly"], "shared.txt"));
    for (const type of ["dragover", "drop"])
      document.body.dispatchEvent(
        new DragEvent(type, { bubbles: true, dataTransfer: dt }),
      );
  });
  await a.click("#all");
  assert.equal(await a.locator("#recipients [aria-pressed=true]").count(), 2);
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(480);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/send.png" });
  }
  await a.click("#sendFiles");
  await Promise.all(
    [b, c].map(async (p) => {
      await p.waitForSelector(".row .primary");
      const download = p.waitForEvent("download");
      await p.tap(".row .primary");
      assert.equal(
        readFileSync(await (await download).path(), "utf8"),
        "Shared directly",
      );
    }),
  );
  assert.equal(await other.locator(".row").count(), 0);
  console.log("Drag and drop to two independent receivers OK");
  const snapMobile = async (name) => {
    if (process.env.DROPGO_PREVIEWS) {
      await b.waitForTimeout(410);
      await b.screenshot({
        path: process.env.DROPGO_PREVIEWS + "/" + name + ".png",
      });
    }
  };
  await snapMobile("receive");
  const again = b.waitForEvent("download");
  await b.tap(".saveFile");
  assert.equal(
    readFileSync(await (await again).path(), "utf8"),
    "Shared directly",
  );
  await b.tap("#clear");
  await b.tap("#hide");
  await b.tap("#home");
  await b.waitForFunction(() => scrollY === 0);
  await snapMobile("phone");
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [844, 390],
    [390, 844],
  ]) {
    await b.setViewportSize({ width, height });
    assert.ok(
      await b.evaluate(() => {
        const home = document.querySelector("#home").getBoundingClientRect();
        const menu = document.querySelector("#menu").getBoundingClientRect();
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          home.right <= menu.left &&
          menu.right <= innerWidth
        );
      }),
      "Mobile header " + width,
    );
  }
  const pickerMobile = b.waitForEvent("filechooser");
  await b.tap("#pick");
  await (
    await pickerMobile
  ).setFiles({
    name: "Project notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Shared by touch"),
  });
  await b.tap('#recipients .card:has([data-i="smartphone"])');
  await snapMobile("mobile-send");
  for (const width of [320, 360, 390, 430, 768]) {
    await b.setViewportSize({ width, height: 780 });
    assert.ok(
      await b.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector("dialog").scrollWidth <=
            document.querySelector("dialog").clientWidth,
      ),
    );
  }
  await b.setViewportSize({ width: 390, height: 844 });
  await b.tap("#sendFiles");
  const received = c.waitForEvent("download");
  await c.tap(".row .primary");
  assert.equal(
    readFileSync(await (await received).path(), "utf8"),
    "Shared by touch",
  );
  console.log(
    "Touch picker, mobile recipients, download retry and mobile-to-mobile transfer OK",
  );
  const tethered = await page(
    process.env.DROPGO_HOTSPOT_IP || "2001:db8:23::7",
    "Pixel 7",
  );
  await tethered.waitForSelector("#devices .card");
  await other.waitForSelector("#devices .card");
  assert.ok(
    await tethered.evaluate(() =>
      [...ws.links.values()].some((l) => l.peer && l.bridge),
    ),
  );
  assert.equal(await tethered.locator("#devices .card").count(), 1);
  const automatic = tethered.waitForEvent("filechooser");
  await tethered.tap("#pick");
  await (
    await automatic
  ).setFiles({
    name: "automatic.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("automatic"),
  });
  await tethered.tap("#recipients .card");
  await tethered.tap("#sendFiles");
  const autoDownload = other.waitForEvent("download");
  await other.click(".row .primary");
  assert.equal(
    readFileSync(await (await autoDownload).path(), "utf8"),
    "automatic",
  );
  console.log(
    "Automatic hotspot detection and transfer across different egress addresses OK",
  );
  await tethered.close();
  await other.reload();
  await other.waitForSelector("#mine .card");
  await other.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await other.bringToFront();
  await other.waitForSelector("#hotspot");
  assert.equal(await other.locator("#inviteURL").count(), 0);
  await Promise.all([other.waitForEvent("load"), other.click("#hotspot")]);
  await other.waitForFunction(
    () => document.querySelector("#inviteQR")?.width === 288,
  );
  await other.click("#copyPrivate");
  const privateLink = await other.evaluate(() =>
    navigator.clipboard.readText(),
  );
  assert.ok(privateLink.startsWith(url + "/#hotspot="));
  assert.equal(await other.inputValue("#inviteURL"), privateLink);
  const android = await page("2001:db8:12::4", "Pixel 7", privateLink);
  await android.waitForSelector("#devices .card");
  await other.waitForSelector("#devices .card");
  assert.equal(await android.locator("#devices .card").count(), 1);
  assert.equal(android.url(), url + "/");
  await other.waitForSelector("#inviteURL", { state: "detached" });
  assert.ok(await other.isHidden("#hotspot"));
  const file = android.waitForEvent("filechooser");
  await android.tap("#pick");
  await (
    await file
  ).setFiles({
    name: "hotspot.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("over hotspot"),
  });
  await android.tap("#recipients .card");
  await android.tap("#sendFiles");
  const saved = other.waitForEvent("download");
  await other.click(".row .primary");
  assert.equal(
    readFileSync(await (await saved).path(), "utf8"),
    "over hotspot",
  );
  console.log(
    "Private pairing across simulated IPv4 and IPv6 egress and direct transfer OK",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
