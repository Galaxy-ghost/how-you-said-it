import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { browser } from "./browser.mjs";

function media(t, name, ...options) {
  const dir = mkdtempSync(join(tmpdir(), "caption-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, name);
  execFileSync("ffmpeg", ["-loglevel", "error", ...options, file]);
  return file;
}
const tone = ["-f", "lavfi", "-i", "sine=d=1:sample_rate=48000"];
const black = ["-f", "lavfi", "-i", "color=black:s=160x90:d=1:r=20"];

async function load(page, file) {
  await page.evaluate(() => {
    document.querySelector("#fixture")?.remove();
    const input = document.createElement("input");
    input.type = "file";
    input.id = "fixture";
    document.body.append(input);
  });
  await page.locator("#fixture").setInputFiles(file);
  return page.evaluate(async () => {
    const { openSource } = await import("/src/engine/source.ts");
    window.source = await openSource(document.querySelector("#fixture").files[0]);
    return window.source.reason;
  });
}

test("Opus pre-skip in WebM, Ogg and MP4", (t) =>
  browser(async (page) => {
    for (const ext of ["webm", "ogg", "mp4"])
      await t.test(ext, async () => {
        const file = media(t, `tone.${ext}`, ...tone, "-c:a", "libopus");
        assert.equal(await load(page, file), null);
        const peak = await page.evaluate(async () => {
          const { readSamples } = await import("/src/engine/samples.ts");
          const samples = await readSamples(window.source);
          return Math.max(...samples.subarray(0, 1600));
        });
        assert.ok(peak > 0.1);
      });
  }));

test("speech samples and exported MP4 keep the same clock", (t) =>
  browser(async (page) => {
    for (const late of ["audio", "video"])
      await t.test(`late ${late}`, async () => {
        const file = media(
          t,
          "offset.mp4",
          ...(late === "audio" ? black : tone),
          "-itsoffset",
          "0.7",
          ...(late === "audio" ? tone : black),
          "-fps_mode",
          "passthrough",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
        );
        assert.equal(await load(page, file), null);
        const times = await page.evaluate(async () => {
          const { readSamples } = await import("/src/engine/samples.ts");
          const { openSource, inputFor } = await import("/src/engine/source.ts");
          const { saveVideo } = await import("/src/engine/save.ts");
          const onset = async (source) =>
            (await readSamples(source)).findIndex((x) => Math.abs(x) > 0.05) / 16000;
          const canvas = new OffscreenCanvas(160, 90);
          const ctx = canvas.getContext("2d");
          const saved = await saveVideo(
            window.source,
            { words: [] },
            {
              canvas,
              resize() {},
              draw(_, frame) {
                ctx.drawImage(frame, 0, 0);
              },
            },
          );
          const input = inputFor(saved);
          try {
            return {
              original: await onset(window.source),
              saved: await onset(await openSource(saved)),
              picture: await (await input.getPrimaryVideoTrack()).getFirstTimestamp(),
              videoEnd: window.source.videoEnd,
            };
          } finally {
            input.dispose();
          }
        });
        const start = late === "audio" ? 0.7 : 0;
        assert.ok(
          Math.abs(times.original - start) < 0.03 &&
            Math.abs(times.saved - start) < 0.03 &&
            Math.abs(times.picture - (0.7 - start)) < 0.001 &&
            Math.abs(times.videoEnd - times.picture - 1) < 0.001,
          JSON.stringify(times),
        );
      });
  }));

test("the 1080 square encoder does not inherit the 4K rate", (t) =>
  browser(async (page) => {
    const file = media(
      t,
      "large.mp4",
      "-f",
      "lavfi",
      "-i",
      "color=s=3840x2160:d=0.1:r=60",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
    );
    assert.equal(await load(page, file), null);
    const rates = await page.evaluate(async () => {
      const { videoConfig } = await import("/src/engine/source.ts");
      const rate = (size) => videoConfig(window.source, size).quality._bitrate;
      return [rate({ width: 1080, height: 1080 }), rate(window.source)];
    });
    assert.ok(
      rates[0] < 15_000_000 && rates[0] < rates[1] && rates[1] <= 50_000_000,
      JSON.stringify(rates),
    );
  }));

test("a held frame stays covered up to its exclusive end", (t) =>
  browser(async (page) => {
    const file = media(
      t,
      "hold.mp4",
      ...black,
      "-vf",
      "select=eq(n\\,0)+gte(n\\,14)",
      "-fps_mode",
      "vfr",
      "-c:v",
      "libx264",
    );
    assert.equal(await load(page, file), null);
    const times = await page.evaluate(async () => {
      const { findPeople, packPeople, unpackPeople } = await import("/src/engine/people.ts");
      let first;
      const people = await findPeople(window.source, {
        onPeople(p) {
          first = p.timeAt(p.frames);
        },
      });
      const restored = await unpackPeople(packPeople(people));
      return [first, people.timeAt(people.frames), restored.timeAt(restored.frames)];
    });
    assert.deepEqual(times, [0.7, 1, 1]);
  }));

test("saving without OPFS createWritable still produces a file", (t) =>
  browser(async (page) => {
    assert.equal(await load(page, media(t, "sound.wav", ...tone)), null);
    const bytes = await page.evaluate(async () => {
      delete FileSystemFileHandle.prototype.createWritable;
      const { saveSound } = await import("/src/engine/save.ts");
      const file = await saveSound(window.source);
      return (await file.arrayBuffer()).byteLength;
    });
    assert.ok(bytes > 90000);
  }));

test("only the owner tab replaces a live disk export", (t) =>
  browser(async (page) => {
    const file = media(t, "sound.wav", ...tone);
    const keys = () =>
      page.evaluate(async () => Array.fromAsync((await navigator.storage.getDirectory()).keys()));
    const save = async (tab) => {
      assert.equal(await load(tab, file), null);
      return tab.evaluate(async () => {
        const { saveSound } = await import("/src/engine/save.ts");
        window.saved = await saveSound(window.source);
        return window.saved.name;
      });
    };
    assert.equal(await save(page), "sound.wav");
    const [first] = await keys();
    assert.ok(first);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await save(other);
    assert.equal((await keys()).length, 2);
    assert.ok(
      await page.evaluate(async () => (await window.saved.arrayBuffer()).byteLength > 90000),
    );
    await save(other);
    assert.equal((await keys()).length, 2);
    assert.ok((await keys()).includes(first));
    await other.goto("about:blank");
    await page.waitForFunction(
      async () =>
        (await Array.fromAsync((await navigator.storage.getDirectory()).keys())).length === 1,
    );
    assert.deepEqual(await keys(), [first]);
    await page.evaluate(async () => {
      const { saveSound } = await import("/src/engine/save.ts");
      const stop = new AbortController();
      await saveSound(window.source, { signal: stop.signal, onProgress: () => stop.abort() }).catch(
        (e) => {
          if (e.name !== "AbortError") throw e;
        },
      );
    });
    assert.deepEqual(await keys(), []);
    await page.evaluate(async (name) => {
      const root = await navigator.storage.getDirectory();
      await root.getFileHandle(name, { create: true });
      await root.getFileHandle("mine.wav", { create: true });
    }, first);
    await page.reload();
    await page.evaluate(() => import("/src/engine/save.ts").then(() => null));
    await page.waitForFunction(
      async () =>
        (await Array.fromAsync((await navigator.storage.getDirectory()).keys())).length === 1,
    );
    assert.deepEqual(await keys(), ["mine.wav"]);
  }));

test("loss of drawing storage reports the size and discards the export", (t) =>
  browser(
    async (page) => {
      assert.equal(await load(page, media(t, "film.mp4", ...black)), null);
      const result = await page.evaluate(async () => {
        const { picture } = await import("/src/type/picture.ts");
        const { saveVideo } = await import("/src/engine/save.ts");
        const canvas = document.createElement("canvas");
        const painter = picture(canvas, {});
        try {
          canvas.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext();
          const error = await saveVideo(window.source, { words: [] }, painter).catch(
            (e) => e.message,
          );
          return {
            error,
            files: await Array.fromAsync((await navigator.storage.getDirectory()).keys()),
          };
        } finally {
          painter.destroy();
        }
      });
      assert.deepEqual(result.files, []);
      assert.match(result.error, /160 × 90/);
      assert.match(result.error, /smaller/i);
    },
    ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  ));

test("a second film uses the pinned people model with its network disconnected", (t) =>
  browser(async (page) => {
    const portrait = (name, duration) =>
      media(
        t,
        name,
        "-ss",
        "12.5",
        "-i",
        ".audit/design/shared/scene.mp4",
        "-t",
        duration,
        "-an",
        "-vf",
        "crop=810:1080,scale=360:480",
        "-c:v",
        "libx264",
      );
    const find = async (file) => {
      assert.equal(await load(page, file), null);
      return page.evaluate(async () => {
        const { findPeople } = await import("/src/engine/people.ts");
        return !!(await findPeople(window.source)).cutout(0.02);
      });
    };
    assert.ok(await find(portrait("one.mp4", "0.12")));
    await page.evaluate(async () => {
      const cache = await caches.open("how-you-said-it-people");
      const [key] = await cache.keys();
      await cache.put(key.url.replace(/resolve\/[^/]+/, "resolve/old"), await cache.match(key));
    });
    await page.context().route("**/*.onnx", (route) => route.abort("internetdisconnected"));
    assert.ok(await find(portrait("two.mp4", "0.2")));
    const urls = await page.evaluate(async () => {
      const names = await caches.keys();
      return (await Promise.all(names.map(async (name) => (await caches.open(name)).keys())))
        .flat()
        .map((k) => k.url);
    });
    assert.ok(!urls.some((url) => url.includes("/resolve/old/")));
    assert.ok(
      urls.some((url) => /pp-humansegv2-lite-onnx\/resolve\/[a-f0-9]{40}\/model.onnx$/.test(url)),
    );
  }));
