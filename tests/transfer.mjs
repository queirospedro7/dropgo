import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import {
  createReadStream,
  writeFileSync,
  rmSync,
  mkdtempSync,
  truncateSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "dropgo-"));
const server = spawn(process.execPath, ["server/index.mjs"], {
  env: { ...process.env, PORT: "18443", DROPGO_IP: "127.0.0.1" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
const diskProfiles = [];
const errors = [];
const httpUploads = [],
  frames = [];
try {
  const start = (await once(server.stdout, "data"))[0]
    .toString()
    .trim()
    .split(" ")
    .at(-1);
  browser = await chromium.launch({ channel: "msedge" });
  async function page(url, disk = false) {
    const options = {
      ignoreHTTPSErrors: true,
      viewport: { width: 1366, height: 960 },
    };
    const diskProfile = disk
      ? await chromium.launchPersistentContext(
          join(dir, "edge" + diskProfiles.length),
          {
            ...options,
            channel: "msedge",
          },
        )
      : null;
    if (diskProfile) diskProfiles.push(diskProfile);
    const p = disk
      ? await diskProfile.newPage()
      : await browser.newPage(options);
    p.setDefaultTimeout(disk ? 180000 : 20000);
    p.on("request", (r) => {
      if (r.method() !== "GET") httpUploads.push(r.method());
    });
    p.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => frames.push(payload)),
    );
    p.on("pageerror", (error) => errors.push(error.message));
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        !(server.killed && m.text().includes("WebSocket connection"))
      )
        errors.push(m.text());
    });
    await p.addInitScript(() => {
      window.showSaveFilePicker = undefined;
    });
    await p.goto(url);
    return p;
  }
  const a = await page(start);
  await a.waitForSelector(".card");
  assert.equal(await a.getAttribute("html", "lang"), "en");
  assert.equal(
    (await a.textContent("h1")).replace(/\s+/g, " ").trim(),
    "Send files to nearby devices.",
  );
  await a.waitForSelector(".launch", { state: "hidden" });
  await a.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await a.evaluate(
      () =>
        getComputedStyle(document.querySelector(".viewCursor")).animationName,
    ),
    "none",
  );
  assert.equal(await a.evaluate(() => document.getAnimations().length), 0);
  await a.emulateMedia({ reducedMotion: "no-preference" });
  const initialTheme = await a.getAttribute("html", "data-theme");
  await a.click("#theme");
  await a.reload();
  await a.waitForSelector("#mine .card");
  assert.notEqual(await a.getAttribute("html", "data-theme"), initialTheme);
  await a.click("#theme");
  const firstName = await a.innerText("#mine b");
  await a.click("#explore");
  await a.waitForFunction(
    () =>
      document.querySelector("#stage").getBoundingClientRect().top <=
      innerHeight * 0.18,
  );
  await a.click("#mine .card");
  await a.getByText("Generate new name").click();
  await a.waitForFunction(
    (old) => document.querySelector("#mine b").innerText !== old,
    firstName,
  );
  console.log("Saved theme and random name OK");
  await a.screenshot({ path: join(dir, "preview.png") });
  await a.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await a.screenshot({ path: join(dir, "mobile.png") });
  await a.setViewportSize({ width: 1366, height: 960 });
  const link = start.split("#")[0];
  const b = await page(link, process.argv.includes("--large"));
  await b.waitForSelector(".card");
  await a.waitForSelector("#devices .card");
  const peer = a.locator("#devices .card").first();
  // Renaming leaves the pointer on the central device, which pauses the orbit.
  await a.mouse.move(0, 0);
  const before = await peer.boundingBox();
  await a.waitForTimeout(500);
  assert.notDeepEqual(await peer.boundingBox(), before);
  const target = await peer.boundingBox();
  await a.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await a.waitForSelector("#devices .card:hover");
  const paused = await peer.boundingBox();
  await a.waitForTimeout(300);
  assert.deepEqual(await peer.boundingBox(), paused);
  await a.mouse.move(0, 0);
  console.log("Orbit movement and pause OK");
  await a.screenshot({ path: join(dir, "paired.png") });
  assert.equal(await b.locator("dialog[open]").count(), 0);
  assert.equal(await b.evaluate(() => me.admin), false);
  const c = await page(link);
  await b.waitForSelector("#devices .card:nth-child(2)");
  assert.equal(
    await b.evaluate(() => new Set(people.map((p) => p.name)).size),
    3,
  );
  await c.close();
  await a.waitForFunction(
    () => document.querySelectorAll("#devices .card").length === 1,
  );
  await b.evaluate(() => ws.close());
  await b.waitForFunction(() => ws.readyState === 1 && people.length === 2);
  await a.waitForSelector("#devices .card");
  console.log("Automatic discovery, departure and return OK");
  const file = join(dir, "sample-ç.bin");
  writeFileSync(file, randomBytes(64 * 1024 * 1024));
  async function hash(path) {
    let h = createHash("sha256");
    for await (const chunk of createReadStream(path)) h.update(chunk);
    return h.digest("hex");
  }
  await a.setInputFiles("#files", file);
  await a.click("dialog .card");
  await a.click("#sendFiles");
  await b.click(".row .mini");
  await a.waitForSelector('.row:has-text("cancelled")');
  console.log("Rejection OK");
  // Substitute just the OS picker, keeping real writable streams and files.
  await b.evaluate(() => {
    let first = true;
    window.showSaveFilePicker = async ({ suggestedName }) => {
      if (first) {
        first = false;
        throw new DOMException("Cancel", "AbortError");
      }
      return (await navigator.storage.getDirectory()).getFileHandle(
        suggestedName,
        { create: true },
      );
    };
  });
  const sample = randomBytes(1024 * 1024 + 15);
  await a.setInputFiles("#files", [
    { name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
    {
      name: "test-file.bin",
      mimeType: "application/octet-stream",
      buffer: sample,
    },
  ]);
  await a.click("dialog .card");
  await a.click("#sendFiles");
  const row = b.locator(".row").filter({ hasText: "test-file.bin" });
  await row.locator(".primary").click();
  await row.locator(".primary:enabled").waitFor();
  await row.locator(".primary").click();
  await b
    .locator(".row")
    .filter({ hasText: "empty.txt" })
    .locator(".primary")
    .click();
  await b
    .locator(".row")
    .filter({ hasText: "complete" })
    .nth(1)
    .waitFor({ state: "attached" });
  const saved = await b.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const zero = await (await root.getFileHandle("empty.txt")).getFile();
    const file = await (await root.getFileHandle("test-file.bin")).getFile();
    window.showSaveFilePicker = undefined;
    return [
      zero.size,
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
        ),
      ),
    ];
  });
  assert.equal(saved[0], 0);
  assert.deepEqual(
    Buffer.from(saved[1]),
    createHash("sha256").update(sample).digest(),
  );
  console.log("Saving, picker cancellation, batch and empty file OK");
  console.log(
    "Private quota",
    await b.evaluate(async () => (await navigator.storage.estimate()).quota),
  );
  const other = await page(link, process.argv.includes("--large"));
  console.log(
    "Receiver quota",
    await other.evaluate(
      async () => (await navigator.storage.estimate()).quota,
    ),
  );
  await other.waitForSelector(".card");
  await b.waitForSelector("#devices .card:nth-child(2)");
  for (const [from, to] of [
    [a, b],
    [b, other],
  ]) {
    if (from === b && process.argv.includes("--large"))
      truncateSync(file, 2 ** 31 + 1001);
    await from.setInputFiles("#files", file);
    await from
      .locator("dialog .card")
      .nth(from === b ? 1 : 0)
      .click();
    await from.click("#sendFiles");
    await to.waitForSelector(".row .primary");
    const transport = await to.evaluate(async () => {
      const current = [...jobs.values()].find((j) => j.get && !j.status);
      const pc = current.session.pc;
      return [
        pc.sctp.transport.state,
        pc.getConfiguration().iceServers.length,
        pc.sctp.transport.iceTransport.getSelectedCandidatePair()?.remote.type,
      ];
    });
    assert.deepEqual(transport, ["connected", 0, "host"]);
    console.log("Direct DTLS connection OK");
    for (const p of [from, to]) {
      assert.equal(await p.locator(".pin").first().isVisible(), false);
      await p.locator(".verification summary").first().click();
    }
    assert.equal(
      await to.locator(".pin").first().innerText(),
      await from.locator(".pin").first().innerText(),
    );
    if (from === b) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
      console.log("Server stopped before acceptance");
    }
    const download = to.waitForEvent("download", { timeout: 1200000 });
    const startTime = Date.now();
    await to.click(".row .primary");
    for (const p of [from, to]) {
      await p.waitForFunction(
        () =>
          document.querySelector("#flows path")?.getAttribute("d") &&
          document.querySelector(".details progress")?.value > 0 &&
          document
            .querySelector(".details div span")
            ?.textContent.includes("/s"),
      );
      assert.equal(await p.locator("#panel").isVisible(), false);
    }
    const controller = from === a ? from : to;
    const remote = controller === from ? to : from;
    await controller.waitForFunction(() =>
      document.querySelector(".eta")?.textContent.includes("≈"),
    );
    await controller.click("#live .hold");
    await remote.waitForSelector("#flows path.paused");
    const offset = () =>
      from.evaluate(() => [...jobs.values()].find((j) => j.flow).bytes);
    const stopped = await offset();
    assert.ok(stopped > 0);
    await from.waitForTimeout(700);
    assert.equal(await offset(), stopped);
    assert.ok(await remote.locator("#live .hold").isDisabled());
    assert.match(
      await controller
        .locator("#live .hold i")
        .evaluate((i) => getComputedStyle(i).maskImage),
      /data:image\/svg/,
    );
    await controller.screenshot({ path: join(dir, "paused.png") });
    await controller.click("#live .hold");
    await from.waitForFunction(
      (n) => [...jobs.values()].some((j) => j.flow && j.bytes > n),
      stopped,
    );
    console.log("Pause and resume OK", stopped);
    if (from === a) {
      await from.waitForFunction(
        () =>
          document.querySelector(".details progress")?.value > 0.34 &&
          document.querySelector(".eta")?.textContent.includes("≈"),
      );
      assert.match(
        await from.locator(".details div span").innerText(),
        /[1-9]\d*% · [1-9].*B\/s/,
      );
      await from.screenshot({ path: join(dir, "live.png") });
      await to.setViewportSize({ width: 390, height: 844 });
      await to.click("#theme");
      await to.screenshot({ path: join(dir, "live-mobile.png") });
      await to.setViewportSize({ width: 1366, height: 960 });
    }
    console.log("Motion and metrics on both devices OK");
    const log = setInterval(
      async () =>
        console.log(
          await to
            .locator(".details div span")
            .first()
            .innerText()
            .catch(() => ""),
        ),
      30000,
    );
    const d = await Promise.race([
      download,
      to
        .locator(".row")
        .first()
        .getByText(/failed|expired/)
        .waitFor({ timeout: 1200000 })
        .then(() => {
          throw Error("Receive failed");
        }),
    ]).finally(() => clearInterval(log));
    assert.equal(d.suggestedFilename(), "sample-ç.bin");
    const received = await d.path();
    console.log("Download ms", Date.now() - startTime);
    assert.equal(await hash(received), await hash(file));
    await from
      .locator(".row")
      .first()
      .getByText(/complete/)
      .waitFor({ state: "attached" });
    assert.equal(await from.locator("#flows path").count(), 0);
    console.log("SHA-256 OK");
  }
  assert.deepEqual(errors, []);
  assert.equal(httpUploads.length, 0);
  for (const payload of frames) {
    assert.equal(typeof payload, "string");
    assert.ok(
      ["login", "signal", "randomName"].includes(JSON.parse(payload).type),
    );
    assert.doesNotMatch(payload, /sample-|test-file\.bin|empty\.txt/);
  }
  console.log("No HTTP upload or file names in signalling");
} finally {
  for (const ctx of diskProfiles) await ctx.close();
  await browser?.close();
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
