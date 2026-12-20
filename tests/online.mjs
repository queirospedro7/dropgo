import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:https";
import { chromium, devices } from "playwright";

import { networkInterfaces } from "node:os";
import { getCache } from "@vercel/functions";
import { createHash } from "node:crypto";
import api from "../api/nearby.js";
import { tls } from "../server/tls.mjs";
import { files } from "../server/assets.mjs";
const addresses = Object.values(networkInterfaces())
  .flat()
  .filter(
    (a) =>
      !a.internal &&
      a.family === "IPv4" &&
      /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(a.address),
  )
  .map((a) => a.address);
let sealed = 0;
const headers = JSON.parse(readFileSync("vercel.json", "utf8")).headers[0]
  .headers;
const server = createServer(tls, async (req, res) => {
  for (const { key, value } of headers) res.setHeader(key, value);
  if (req.url === "/api/nearby") {
    let text = "";
    for await (const chunk of req) text += chunk;
    req.body = JSON.parse(text);
    assert.ok(!text.includes("192.168.31.42"));
    for (const address of addresses)
      assert.ok(
        !text.includes(address),
        "No raw private addresses in signalling",
      );
    if (req.body.signal) {
      assert.ok(req.body.signal.sdp.startsWith("sealed:"));
      sealed++;
    }
    req.headers["x-vercel-forwarded-for"] =
      req.headers["x-test-ip"] || "192.0.2.1";
    res.status = (n) => {
      res.statusCode = n;
      return res;
    };
    res.json = (data) => res.end(JSON.stringify(data));
    return api(req, res);
  }
  const type =
    req.url === "/nearby.js"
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
async function page(ip, profile, numeric = false) {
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
  if (numeric)
    await p.addInitScript((ips) => {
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
              .split("\r\n")
              .flatMap((line) =>
                line.startsWith("a=candidate:") && line.includes(".local")
                  ? ips.map((ip) => line.replace(/[a-z0-9-]+\.local\.?/i, ip))
                  : line,
              )
              .join("\r\n"),
          };
        },
      });
    }, addresses);
  if (profile === "iPhone 13")
    await p.addInitScript(() => {
      // Simulate a mobile browser unable to advertise any candidates.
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
              .replace(/^a=candidate:[^\r\n]*\r?\n/gm, "")
              .replace(/^c=IN IP4 .*$/gm, "c=IN IP4 192.168.31.42"),
          };
        },
      });
    });
  await p.goto(url);
  await p.waitForSelector("#mine .card");
  return p;
}
try {
  const a = await page("192.0.2.1");
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  assert.ok(await a.isHidden("#address"));
  assert.ok(await a.isHidden("#pair"));
  await a.click("#help");
  await a.waitForSelector("dialog[open]");
  if (process.env.DROPGO_PREVIEWS) {
    await a.waitForTimeout(500);
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/help.png" });
  }
  await a.keyboard.press("Escape");
  await a.waitForSelector("dialog", { state: "hidden" });
  await a.click("#settings");
  for (let i = 0; i < 3; i++) {
    const previous = await a.inputValue("#deviceName");
    await a.getByText("Generate new name").click();
    assert.notEqual(await a.inputValue("#deviceName"), previous);
    assert.equal(
      await a.inputValue("#deviceName"),
      await a.innerText("#mine b"),
    );
  }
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
  assert.equal(await a.innerText("#home"), "Drop&Go");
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
  assert.ok(
    await a.evaluate(async () => {
      const list = document.querySelector(".fileList");
      const until = performance.now() + 400;
      do {
        if (
          list.scrollWidth > list.clientWidth ||
          list.scrollHeight > list.clientHeight
        )
          return false;
        await new Promise(requestAnimationFrame);
      } while (performance.now() < until);
      return true;
    }),
    "No transient overflow during file selection",
  );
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
  const cache = getCache({ namespace: "dropgo-v2" });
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
  await a.mouse.wheel(230, 1200);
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
  assert.equal(await a.evaluate(() => scrollX), 0);
  await a.mouse.move(1, 1);
  await a.waitForTimeout(500);
  if (process.env.DROPGO_PREVIEWS)
    await a.screenshot({ path: process.env.DROPGO_PREVIEWS + "/devices.png" });
  await b.setViewportSize({ width: 390, height: 844 });
  const touch = await b.context().newCDPSession(b);
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 260, y: 630 }],
  });
  for (let i = 1; i <= 10; i++)
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 260 - i * 15, y: 630 - i * 30 }],
    });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await b.waitForFunction(() => scrollY > 0);
  assert.ok(
    await b.evaluate(
      () =>
        scrollX === 0 && document.documentElement.scrollWidth === innerWidth,
    ),
  );
  await touch.detach();
  await b.tap("#home");
  await b.waitForFunction(() => scrollY === 0);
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
  assert.equal(await a.locator(".fileLine").count(), 1);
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
  await b.tap("#completion .saveAgain");
  assert.equal(
    readFileSync(await (await again).path(), "utf8"),
    "Shared directly",
  );
  await b.tap("#activity");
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
  assert.equal(await other.locator("#devices .card").count(), 0);
  await b.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  assert.ok(await b.evaluate(() => scrollY > 0));
  await b.reload();
  await b.waitForSelector("#mine .card");
  assert.equal(await b.evaluate(() => scrollY), 0);
  assert.equal(
    await b
      .locator("#pick")
      .evaluate((button) => getComputedStyle(button).webkitTapHighlightColor),
    "rgba(0, 0, 0, 0)",
  );
  if (addresses.length) {
    const desktop = await page("192.0.2.55", undefined, true);
    const phone = await page("192.0.2.55", "Pixel 7", true);
    await Promise.all(
      [desktop, phone].map((p) => p.waitForSelector("#devices .card")),
    );
    for (const p of [desktop, phone]) {
      assert.equal(await p.locator("#devices .card").count(), 1);
      assert.equal(await p.locator("dialog[open]").count(), 0);
    }
    assert.ok(sealed >= 2);
    const pickerEvent = phone.waitForEvent("filechooser");
    await phone.tap("#pick");
    await (
      await pickerEvent
    ).setFiles({
      name: "local.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Private local connection"),
    });
    await phone.tap("#recipients .card");
    await phone.tap("#sendFiles");
    const downloadEvent = desktop.waitForEvent("download");
    await desktop.click(".row .primary");
    assert.equal(
      readFileSync(await (await downloadEvent).path(), "utf8"),
      "Private local connection",
    );
    const mixed = await page("192.0.2.55");
    await mixed.waitForFunction(
      () => document.querySelectorAll("#devices .card").length === 2,
    );
    console.log("Mixed LAN discovery OK");
    console.log(
      "Direct transfer with numeric-only LAN candidates and encrypted signalling OK",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
