import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { browser } from "./browser.mjs";

const scene = ".audit/design/shared/scene.mp4";
function verify(file, still) {
  const { streams } = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file]),
  );
  const video = streams.find((s) => s.codec_type === "video");
  assert.deepEqual(
    [video.codec_name, video.width, video.height, Number(video.nb_frames)],
    ["h264", 1080, 1080, 695],
  );
  assert.ok(streams.some((s) => s.codec_type === "audio" && s.codec_name === "aac"));
  const pixels = (path, filter) =>
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-i",
      path,
      "-frames:v",
      "1",
      "-vf",
      `${filter}scale=270:270`,
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
  // The video track starts after the audio. Use presentation times, not a zero-based frame rate.
  const { frames } = JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "frame=pts_time",
      "-of",
      "json",
      file,
    ]),
  );
  const frame = frames.findLastIndex((f) => Number(f.pts_time) <= 14.95);
  const a = pixels(still, ""),
    b = pixels(file, `select=eq(n\\,${frame}),`);
  assert.equal(a.length, 270 * 270 * 3);
  assert.equal(b.length, a.length);
  const difference = a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
  console.log("Mean RGB difference", difference);
  assert.ok(difference < 5);
}
const graphics = [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE,WebGPU",
  "--disable-vulkan-surface",
];

test("Enter commits once and undo restores a pull after a split", () =>
  browser(async (page) => {
    await page.goto(`${page.url()}?at=14.95`);
    const cursor = page.locator("#cursor"),
      input = page.locator(".field:not([inert])");
    await page.locator("[data-demo]").waitFor();
    await page.waitForFunction(() => document.querySelector("#picture").width > 0);
    await cursor.focus();
    await cursor.press("Enter");
    await input.fill("Barb Ra");
    await input.press("Enter");
    assert.equal(await input.isVisible(), false);
    assert.equal(await cursor.evaluate((e) => e === document.activeElement), true);
    await cursor.press("ArrowRight");
    await cursor.press("ArrowRight");
    const label = () => cursor.getAttribute("aria-label");
    const before = await label();
    assert.match(before, /^Stop/);
    await cursor.press("ArrowDown");
    assert.notEqual(await label(), before);
    await cursor.press("Control+z");
    assert.equal(await label(), before);
    await cursor.press("Enter");
    assert.match(await page.locator("#say p").innerText(), /one at a time/);
    await input.fill("Stopit");
    assert.equal(
      await page.locator('[data-id="fix-all"]:not([inert])').innerText(),
      "Change all 3",
    );
    await input.press("Enter");
    assert.match(await label(), /^Stopit/);
  }, graphics));

test("a bad drop leaves listening live and stopping releases the whole picture", () =>
  browser(async (page) => {
    await page.locator("[data-demo]").waitFor();
    await page.locator("#file").setInputFiles(scene);
    const stop = page.locator('[data-id="stop"]:not([inert])');
    await stop.waitFor();
    await page.waitForFunction(
      async () => (await import("/src/page/state.ts")).app.pic.lines.length > 0,
    );
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["bad"], "bad.mp4"));
      window.dispatchEvent(new DragEvent("drop", { dataTransfer }));
    });
    await page
      .getByText(/cannot read/i)
      .first()
      .waitFor({ timeout: 5000 });
    assert.equal(await stop.isVisible(), true);
    await stop.click();
    await page.locator('[data-id="video"]').waitFor();
    const { reach, words } = await page.evaluate(async () => {
      const { app } = await import("/src/page/state.ts");
      return {
        reach: app.pic.settings.reach,
        words: app.pic.lines.flatMap((l) => l.words.map((p) => p.word.id)),
      };
    });
    assert.equal(reach, 1);
    assert.ok(words.every((id) => id >= 0));
    if (!words.length) assert.ok(await page.locator('[data-id="subtitles"]').isDisabled());
  }, graphics));

test("short and silent holds leave the edited film in place", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiet-mic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const wav = join(dir, "silence.wav");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:cl=mono",
    "-t",
    "3",
    wav,
  ]);
  await browser(
    async (page) => {
      await page.locator("[data-demo]").click();
      const square = page.locator('[data-id="shape-square"]:not([inert])');
      await square.click();
      for (const [duration, message] of [
        [0, "Too short"],
        [1200, "Nobody spoke"],
      ]) {
        await page.evaluate(() => document.activeElement.blur());
        await page.keyboard.down("Space");
        await page.getByText("Let go when you are done").waitFor();
        if (duration) await page.waitForTimeout(duration);
        await page.keyboard.up("Space");
        await page.waitForFunction(
          (text) => document.querySelector("#aloud").textContent.includes(text),
          message,
          { timeout: 5000 },
        );
        await page.getByRole("button", { name: "Back to the film" }).click();
        assert.equal(await square.getAttribute("aria-pressed"), "true");
        assert.ok(await page.locator("#undo").isVisible());
      }
    },
    [
      ...graphics,
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav}`,
    ],
  );
});

test("saving explains a full disk and a missing video encoder", () =>
  browser(async (page) => {
    await page.locator("[data-demo]").click();
    await page.locator('[data-id="video"]').waitFor();
    const cdp = await page.context().newCDPSession(page);
    const origin = new URL(page.url()).origin;
    const save = async (id, reason) => {
      await page.locator(`[data-id="${id}"]:not([inert])`).click();
      await page.getByRole("button", { name: "Try again" }).waitFor();
      assert.match(await page.locator("#told p").innerText(), reason);
      assert.deepEqual(await page.locator(".stack button:not([inert])").allInnerTexts(), [
        "Try again",
        "Back to the film",
      ]);
    };
    await cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 65536 });
    await save("only-sound", /not enough space/);
    await cdp.send("Storage.overrideQuotaForOrigin", { origin });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Try again" }).click();
    await download;
    await page.getByRole("button", { name: "Back to the film" }).click();
    await page.evaluate(() => delete window.VideoEncoder);
    await save("video", /cannot make the video/);
  }, graphics));

async function walk(page, phone, dir, url) {
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => requests.push(r.url()));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 350));
  });
  const destination = phone ? "phone" : "computer";
  const shot = async (name) => {
    if (!process.env.APP_SHOTS) return;
    await page.screenshot({ path: `.audit/app/${destination}/${name}.jpg`, quality: 90 });
  };
  const slab = (id) => page.locator(`[data-id="${id}"]:not([inert])`);
  const press = async (id) => {
    if (phone) await slab(id).tap();
    else await slab(id).click();
  };
  const settle = () => page.waitForTimeout(350);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  async function drag(x, y, dy) {
    if (phone) await touch("touchStart", x, y);
    else {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    for (let i = 1; i <= 4; i++) {
      if (phone) await page.waitForTimeout(65);
      if (phone) await touch("touchMove", x, y + (dy * i) / 4);
      else await page.mouse.move(x, y + (dy * i) / 4);
    }
    if (phone) await page.waitForTimeout(250);
    if (phone) await touch("touchEnd");
    else await page.mouse.up();
  }
  const ready = async () => {
    await slab("video").waitFor({ timeout: 120000 });
    await settle();
  };
  const pause = async () => {
    if ((await slab("play").innerText()) === "Pause") await press("play");
  };
  const seek = async () => {
    await page.locator("#reel input").evaluate((input) => {
      input.value = "14.95";
      input.dispatchEvent(new Event("input"));
    });
    await settle();
  };
  await page.goto(`${url}?at=14.95`);
  await page.locator("[data-demo]").waitFor();
  await settle();
  await shot("arrival");
  assert.ok(!requests.some((url) => /onnx|whisper|silero/.test(url)));
  if (!phone)
    await page.evaluate(async () => {
      const { rememberCorrection } = await import("/src/engine/corrections.ts");
      rememberCorrection({ heard: "barbara", text: "Babs" });
    });
  await page.locator("#file").setInputFiles(scene);
  await slab("stop").waitFor();
  await settle();
  await shot("opening");
  if (process.env.APP_SHOTS) {
    await page.waitForTimeout(900);
    await shot("fetching");
    for (const [text, name] of [
      ["Listening", "listening"],
      ["Finding people", "people"],
    ]) {
      await page
        .getByRole("progressbar", { name: text })
        .waitFor({ timeout: 30000 })
        .then(() => shot(name))
        .catch(() => {});
    }
  }
  await ready();
  if (!phone) {
    await press("names");
    await page.getByRole("button", { name: "Forget Babs" }).click();
    await press("again");
    await press("lang-English");
    await ready();
  }
  await pause();
  await seek();
  await shot("ready");
  const cursor = page.locator("#cursor");
  await cursor.focus();
  assert.match(await cursor.getAttribute("aria-label"), /Barbara/i);
  if (phone) {
    await settle();
    const box = await cursor.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else await cursor.press("Enter");
  await page.locator(".field:not([inert])").fill("Barbra");
  await settle();
  assert.equal(await slab("fix-all").innerText(), "Change all 2");
  await shot("fix");
  await press("fix-all");
  await settle();
  await shot("fixed");
  await cursor.focus();
  const word = await cursor.boundingBox();
  await drag(word.x + word.width / 2, word.y + word.height / 2, -38);
  assert.match(await page.locator("#say p").innerText(), /louder/);
  await shot("push");
  const edge = await page.locator("#edge span").boundingBox();
  await drag(edge.x + edge.width / 2, edge.y + 6, phone ? 145 : 270);
  assert.ok(Number(await page.locator("#edge").getAttribute("aria-valuenow")) < 85);
  await shot("edge");
  await settle();
  if (phone) await press("more");
  await press("shape-square");
  if (phone) await press("less");
  await page.mouse.move(1, 1);
  await seek();
  const png = await page.locator("#picture").evaluate((c) => c.toDataURL().split(",")[1]);
  const still = join(dir, "still.png");
  writeFileSync(still, Buffer.from(png, "base64"));
  const downloads = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  await press("video");
  await page.locator("[data-id=stop]:not([inert])").waitFor();
  await page.keyboard.press("Space");
  assert.equal(
    await page.evaluate(async () => (await import("/src/page/state.ts")).video.paused),
    true,
  );
  await press("stop");
  await ready();
  assert.match(await page.locator("#say p").innerText(), /Nothing was saved/);
  const download = page.waitForEvent("download", { timeout: 180000 });
  await press("video");
  await page.getByRole("progressbar", { name: "Saving" }).waitFor();
  await page.waitForTimeout(1300);
  await shot("saving");
  const result = await download;
  const file = join(dir, "out.mp4");
  await result.saveAs(file);
  await settle();
  await shot("saved");
  assert.match(await slab("progress").innerText(), /Saved[\s\S]* MB/);
  assert.deepEqual(downloads, [result.suggestedFilename()]);
  verify(file, still);
  await press("back");
  if (phone) await press("more");
  const subtitle = page.waitForEvent("download");
  await press("subtitles");
  assert.equal(readFileSync(await (await subtitle).path(), "utf8").match(/Barbra/gi)?.length, 2);
  await settle();
  await shot("subtitles");
  await press("back");
  for (const camera of [false, true]) {
    if (camera) {
      if (phone) await press("more");
      await press("camera");
    }
    await settle();
    const button = await slab("talk").boundingBox();
    const x = button.x + button.width / 2,
      y = button.y + button.height / 2;
    if (phone) await touch("touchStart", x, y);
    else {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    await page.getByText("Let go when you are done").waitFor();
    await page.waitForTimeout(2000);
    await shot(camera ? "camera" : "talk");
    await page.waitForTimeout(1600);
    if (phone) await page.waitForTimeout(250);
    if (phone) await touch("touchEnd");
    else await page.mouse.up();
    await ready();
    assert.match(await page.locator("#say p").innerText(), /how you said it/i);
    assert.equal(await page.locator("#edge span").isVisible(), camera);
    await shot(camera ? "filmed" : "said");
    await page.getByRole("button", { name: "Put it back" }).click();
    await ready();
    if (phone) await press("more");
    assert.equal(await slab("shape-square").getAttribute("aria-pressed"), "true");
    const restored = page.waitForEvent("download");
    await press("subtitles");
    assert.equal(readFileSync(await (await restored).path(), "utf8").match(/Barbra/gi)?.length, 2);
    await press("back");
  }
  assert.deepEqual(errors, []);
}
test("open a film, correct both names, pull, crop, save, compare and record", {
  timeout: 720000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "how-you-said-it-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const wav = join(dir, "voice.wav");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-i",
    scene,
    "-t",
    "4",
    "-ar",
    "48000",
    "-ac",
    "1",
    wav,
  ]);
  await browser(
    async (first) => {
      const instance = first.context().browser(),
        url = first.url();
      await first.close();
      for (const phone of [false, true]) {
        const page = await instance.newPage({
          viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
          deviceScaleFactor: phone ? 2 : 1,
          isMobile: phone,
          hasTouch: phone,
        });
        try {
          await walk(page, phone, dir, url);
        } catch (error) {
          console.error(await page.locator("body").innerText());
          throw error;
        } finally {
          await page.close();
        }
      }
    },
    [
      ...graphics,
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav}`,
    ],
  );
});
