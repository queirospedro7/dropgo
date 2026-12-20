import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "dropgo-recovery-"));
const server = spawn(process.execPath, ["server/index.mjs"], {
  env: { ...process.env, PORT: "18446", DROPGO_IP: "127.0.0.1" },
  stdio: ["ignore", "pipe", "inherit"],
});
const contexts = new Set();
async function open(profile) {
  const ctx = await chromium.launchPersistentContext(join(dir, profile), {
    channel: "msedge",
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
  });
  contexts.add(ctx);
  const p = ctx.pages()[0];
  p.setDefaultTimeout(30000);
  p.on("pageerror", console.error);
  p.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  await p.addInitScript(() => {
    window.showSaveFilePicker = undefined;
  });
  await p.goto("https://127.0.0.1:18446");
  await p.waitForSelector("#mine .card");
  assert.ok(await p.evaluate(() => !!Recovery.identity));
  return p;
}
async function close(p) {
  const ctx = p.context();
  await ctx.close();
  contexts.delete(ctx);
}
async function digest(path) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest("hex");
}
try {
  await once(server.stdout, "data");
  const file = join(dir, "original.bin");
  writeFileSync(file, randomBytes(96 * 1024 * 1024 + 417));
  const expected = await digest(file);
  let a = await open("sender"),
    b = await open("receiver");
  const duplicate = await a.context().newPage();
  await duplicate.goto(a.url());
  await duplicate.getByText("Drop&Go is already open").waitFor();
  await duplicate.close();
  await a.setInputFiles("#files", file);
  await a.click("dialog .card");
  await a.click("#sendFiles");
  await b.click(".row .primary");
  await b.waitForFunction(
    () => document.querySelector(".details progress")?.value > 0.1,
  );
  const initialStart = await b.evaluate(
    () => [...jobs.values()].find((j) => j.flow).record.startedAt,
  );
  assert.ok(Number.isFinite(initialStart));
  const first = await b.evaluate(
    () => [...jobs.values()].find((j) => j.flow).record.offset,
  );
  await b.evaluate(() =>
    [...jobs.values()].find((j) => j.flow).session.pc.close(),
  );
  await b.waitForFunction(
    (offset) =>
      [...jobs.values()].some(
        (j) => j.flow && j.resuming && j.record.offset > offset,
      ),
    first,
  );
  const second = await b.evaluate(
    () => [...jobs.values()].find((j) => j.flow).record.offset,
  );
  console.log("Channel restored", first, second);
  await close(a);
  rmSync(file);
  a = await open("sender");
  await a.waitForFunction(
    (offset) =>
      [...jobs.values()].some(
        (j) => j.flow && j.resuming && j.record.offset >= offset,
      ),
    second,
  );
  const third = await a.evaluate(
    () => [...jobs.values()].find((j) => j.flow).record.offset,
  );
  console.log("Resumed after closing the sender", third);
  await close(b);
  await close(a);
  b = await open("receiver");
  await b.waitForSelector("#recovery");
  const download = b.waitForEvent("download", { timeout: 90000 });
  a = await open("sender");
  await a.waitForFunction(
    (offset) =>
      [...jobs.values()].some(
        (j) => j.flow && j.resuming && j.record.offset >= offset,
      ),
    third,
  );
  const resumed = await a.evaluate(
    () => [...jobs.values()].find((j) => j.flow).record.offset,
  );
  console.log("Resumed after closing both browsers at offset", resumed);
  assert.ok(resumed >= third);
  assert.ok(
    await b.evaluate(
      (start) =>
        [...jobs.values()].some(
          (j) => j.record?.startedAt === start && j.priorTime > 0,
        ),
      initialStart,
    ),
  );
  const d = await download;
  assert.equal(await digest(await d.path()), expected);
  for (const p of [a, b]) {
    await p.waitForSelector("#completion");
    await p.click("#completion .mini");
    assert.ok(await p.isHidden("#live"));
  }
  for (const page of [a, b])
    await page.waitForFunction(async () => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open("dropgo-direct");
        r.onsuccess = () => resolve(r.result);
      });
      const count = await new Promise((resolve) => {
        const r = db.transaction("parts").objectStore("parts").count();
        r.onsuccess = () => resolve(r.result);
      });
      db.close();
      return count === 0;
    });
  console.log(
    "SHA-256 integrity after three interruptions and cleanup on both devices OK",
  );
} finally {
  for (const ctx of contexts) await ctx.close();
  server.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
}
