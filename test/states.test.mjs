import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { browser } from "./browser.mjs";

const scene = ".audit/design/shared/scene.mp4";
const dir = mkdtempSync(join(tmpdir(), "states-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const clip = join(dir, "clip.mp4");
execFileSync("ffmpeg", ["-loglevel", "error", "-ss", "12", "-i", scene, "-t", "6", clip]);
const other = join(dir, "other.mp4");
execFileSync("ffmpeg", ["-loglevel", "error", "-ss", "2", "-i", scene, "-t", "4", other]);
const long = join(dir, "long.mp4");
execFileSync("ffmpeg", [
  ...["-loglevel", "error", "-stream_loop", "5", "-i", scene, "-c", "copy", "-t", "150", long],
]);
const flags = [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE,WebGPU",
  "--disable-vulkan-surface",
  "--use-fake-device-for-media-stream",
  "--use-fake-ui-for-media-stream",
];
const parallel = { concurrency: 3 };
const slab = (page, id) => page.locator(`[data-id="${id}"]:not([inert])`);
const field = (page) => page.locator(".field:not([inert])");
const state = (page) =>
  page.evaluate(async () => {
    const { app } = await import("/src/page/state.ts");
    return {
      ui: app.ui,
      file: app.film.source?.file.name,
      words: app.film.take.words.map((w) => w.text),
      previous: app.film.previous?.film.source?.file.name,
      said: app.said,
      waiting: !!app.wait,
      typed: app.fix?.typed,
      index: app.fix?.index,
    };
  });
const until = async (page, done, timeout = 110000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const now = await state(page);
    if (done(now)) return now;
    await page.waitForTimeout(50);
  }
  assert.fail(`Still ${JSON.stringify(await state(page))}`);
};
const at = (ui) => (s) => s.ui === ui;
const listenAgain = async (page) => {
  await slab(page, "again").click();
  await slab(page, "lang-English").click();
  await slab(page, "stop").waitFor();
};
const openWord = (page, find) =>
  page.evaluate(async (find) => {
    const { app } = await import("/src/page/state.ts");
    const { openFix } = await import("/src/page/fix.ts");
    const { words } = app.film.take;
    openFix(find ? words.findIndex((w) => w.text.startsWith(find)) : words.length - 1);
  }, find);
const finished = (page) => until(page, (s) => !s.waiting);

test("a spelling left open keeps its own word when listening replaces the words", parallel, () =>
  browser(async (page) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.locator("[data-demo]").click();
    await slab(page, "again").waitFor();
    await listenAgain(page);
    await openWord(page, "Barbara");
    await finished(page);
    const { ui, words, index } = await state(page);
    if (ui === "fix") {
      assert.match(words[index], /^Barbara/);
      await field(page).fill("Barbra");
      await field(page).press("Enter");
      const after = await state(page);
      assert.match(after.words[index], /^Barbra/);
      assert.equal(
        after.words.filter((w) => /^Stop/.test(w)).length,
        words.filter((w) => /^Stop/.test(w)).length,
      );
    } else assert.equal(ui, "ready");
    await listenAgain(page);
    await openWord(page, "");
    await finished(page);
    const last = await state(page);
    if (last.ui === "fix") await field(page).fill("a");
    assert.deepEqual(errors, []);
    console.log("After listening again:", ui, last.ui);
  }, flags),
);

test("stopping cancels a file that is still being checked", parallel, () =>
  browser(async (page) => {
    await page.locator("[data-demo]").waitFor();
    await page.locator("#file").setInputFiles(scene);
    await slab(page, "stop").waitFor();
    await until(page, (s) => s.file === "scene.mp4" && s.words.length > 0);
    await page.locator("#file").setInputFiles(long);
    await page.waitForTimeout(30);
    await slab(page, "stop").click();
    assert.equal((await state(page)).ui, "ready");
    await page.waitForTimeout(6000);
    const { ui, file } = await state(page);
    assert.deepEqual([ui, file], ["ready", "scene.mp4"]);
  }, flags),
);

test("stopping before the first word returns to the first page", parallel, () =>
  browser(async (page) => {
    await page.locator("[data-demo]").waitFor();
    await page.locator("#file").setInputFiles(clip);
    await slab(page, "stop").click();
    const { ui, words, said } = await state(page);
    assert.equal(ui, "arrival");
    assert.ok(words.length > 0);
    assert.equal(said, "Stopped. The words are as they were.");
    await page.waitForTimeout(500);
    if (process.env.APP_SHOTS)
      await page.screenshot({ path: join(process.env.APP_SHOTS, "stopped.jpg") });
  }, flags),
);

test("a forgotten name stays forgotten and a heard film can be put back", parallel, () =>
  browser(async (page) => {
    await page.locator("[data-demo]").click();
    await slab(page, "shape-square").click();
    await page.locator("#file").setInputFiles(clip);
    await slab(page, "stop").waitFor();
    await finished(page);
    const heard = (await state(page)).words;
    const target = heard.find((w) => /^barbara/i.test(w));
    assert.ok(target, heard.join(" "));
    await page.locator("#file").setInputFiles(other);
    await until(page, (s) => s.waiting);
    const next = await finished(page);
    assert.deepEqual([next.ui, next.file, next.previous], ["ready", "other.mp4", "clip.mp4"]);
    await page.locator("#undo").click();
    const restored = await state(page);
    assert.deepEqual([restored.file, restored.words], ["clip.mp4", heard]);

    await openWord(page, target.slice(0, 4));
    await field(page).fill("Babs");
    await field(page).press("Enter");
    assert.ok((await state(page)).words.some((w) => /^Babs/.test(w)));
    await slab(page, "names").click();
    await page.getByRole("button", { name: "Forget Babs" }).click();
    await slab(page, "back").click();
    assert.ok((await state(page)).words.some((w) => /^Babs/.test(w)));
    await listenAgain(page);
    await finished(page);
    assert.ok(!(await state(page)).words.some((w) => /^Babs/.test(w)));
    await page.locator("#undo").click();
    assert.ok((await state(page)).words.some((w) => /^Babs/.test(w)));
    await page.locator("#undo").click();
    assert.deepEqual((await state(page)).words, heard);
  }, flags),
);

test("the space bar talks again after a hold that was too short", parallel, () =>
  browser(async (page) => {
    await page.locator("[data-demo]").waitFor();
    await page.keyboard.down("Space");
    await until(page, at("talk"));
    await page.keyboard.up("Space");
    await until(page, at("short"));
    await page.keyboard.down("Space");
    await until(page, at("talk"));
    await page.keyboard.up("Space");
    await until(page, at("short"));
  }, flags),
);

test("a browser that cannot encode video still offers every shape for a picture", parallel, () =>
  browser(async (page) => {
    await page.evaluate(() => delete window.VideoEncoder);
    await page.locator("#file").setInputFiles(clip);
    await slab(page, "stop").waitFor();
    await finished(page);
    for (const name of ["film", "wide", "tall", "square"])
      assert.ok(await slab(page, `shape-${name}`).isVisible(), name);
    await slab(page, "shape-tall").click();
    const size = await page.locator("#picture").evaluate((c) => c.width / c.height);
    assert.ok(Math.abs(size - 9 / 16) < 0.01);
  }, flags),
);
