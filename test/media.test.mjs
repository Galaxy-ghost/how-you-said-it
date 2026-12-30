import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { browser } from "./browser.mjs";

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-loglevel", "error", ...args]);
const probe = (file) =>
  JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]),
  );
const times = (file) =>
  JSON.parse(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v",
      "-show_entries",
      "frame=pts_time",
      "-of",
      "json",
      file,
    ]),
  ).frames.map((f) => Number(f.pts_time));
const hash = (file) =>
  ffmpeg("-i", file, "-map", "0:a", "-c", "copy", "-f", "hash", "-").toString();
const pixel = (file, time) =>
  ffmpeg(
    "-ss",
    time,
    "-i",
    file,
    "-frames:v",
    "1",
    "-vf",
    "crop=8:8:10:10",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-",
  )[0];

test("export keeps the picture timeline, orientation and original audio", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "caption-export-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const normal = join(dir, "normal.mp4"),
    phone = join(dir, "phone.mp4"),
    vfr = join(dir, "vfr.mp4"),
    audio = join(dir, "audio.m4a"),
    mute = join(dir, "mute.webm");
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "color=black:s=320x180:d=2:r=24",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=2:sample_rate=48000",
    "-vf",
    "drawbox=288:0:32:32:white:fill",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    normal,
  );
  ffmpeg("-display_rotation", "90", "-i", normal, "-c", "copy", phone);
  ffmpeg(
    "-i",
    normal,
    "-vf",
    "select=lt(t\\,1)+not(mod(n\\,3))",
    "-fps_mode",
    "vfr",
    "-c:a",
    "copy",
    vfr,
  );
  ffmpeg("-i", normal, "-vn", "-c", "copy", audio);
  ffmpeg("-i", normal, "-an", "-vf", "scale=321:181,setsar=1,format=yuv420p", "-c:v", "libvpx-vp9", mute);
  const scene = join(dir, "scene.mp4");
  copyFileSync(".audit/design/shared/scene.mp4", scene);
  await browser(async (page) => {
    for (const input of [phone, vfr, audio, mute, scene]) {
      await page.setContent('<input type="file">');
      await page.locator("input").setInputFiles(input);
      const download = page.waitForEvent("download", { timeout: 60000 });
      const result = await page.evaluate(async () => {
        const { openSource } = await import("/src/engine/source.ts");
        const { readSamples } = await import("/src/engine/samples.ts");
        const { saveSound, saveVideo } = await import("/src/engine/save.ts");
        const { measure } = await import("/src/engine/voice.ts");
        const source = await openSource(document.querySelector("input").files[0]);
        if (source.reason) throw new Error(source.reason);
        const samples = await readSamples(source);
        const take = measure(samples, [{ start: 0.5, end: 1.5, text: "test" }]);
        const canvas = new OffscreenCanvas(1, 1);
        const ctx = canvas.getContext("2d");
        const painter = {
          canvas,
          resize(w, h) {
            canvas.width = w;
            canvas.height = h;
          },
          draw(t, frame, take) {
            ctx.fillStyle = "black";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            if (frame) ctx.drawImage(frame, 0, 0);
            if (take.words.some((w) => w.start <= t && w.end > t)) {
              ctx.fillStyle = "red";
              ctx.fillRect(0, 0, 32, 32);
            }
          },
          destroy() {},
        };
        const handle = await (await navigator.storage.getDirectory()).getFileHandle("test.mp4", {
          create: true,
        });
        const cancel = new AbortController();
        const options = {
          handle: source.file.name === "scene.mp4" ? undefined : handle,
          size: source.hasVideo ? undefined : { width: 144, height: 256 },
        };
        const error = await saveVideo(source, take, painter, {
          ...options,
          signal: cancel.signal,
          onProgress: () => cancel.abort(),
        }).catch((e) => e.name);
        const progress = [];
        const video = await saveVideo(source, take, painter, {
          ...options,
          onProgress: (p) => progress.push(p),
        });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(video);
        link.download = "result.mp4";
        link.click();
        const sound = source.hasAudio ? await saveSound(source) : null;
        const encode = async (file) => new Uint8Array(await file.arrayBuffer()).toBase64();
        return {
          source,
          error,
          progress,
          samples: samples.length,
          files: await Array.fromAsync((await navigator.storage.getDirectory()).keys()),

          sound: sound && (await encode(sound)),
        };
      });
      assert.equal(result.error, "AbortError");
      assert.deepEqual(result.files, ["test.mp4"]);
      assert.equal(result.progress.at(-1), 1);
      assert.ok(Math.abs(result.samples - result.source.duration * 16000) < 2);
      const out = `${input}.out.mp4`;
      await (await download).saveAs(out);
      const src = probe(input);
      const dst = probe(out);
      const stream = dst.streams.find((s) => s.codec_type === "video");
      assert.equal(stream.codec_name, "h264");
      assert.ok(
        Math.abs(src.format.duration - dst.format.duration) < 0.05,
        `${input} ${src.format.duration} vs ${dst.format.duration}`,
      );
      assert.deepEqual(
        [stream.width, stream.height],
        input === audio
          ? [144, 256]
          : input === scene
            ? [1440, 1080]
            : input === phone
              ? [180, 320]
              : [320, 180],
      );
      if (input === phone) {
        assert.ok(!stream.side_data_list?.some((s) => s.rotation));
        assert.deepEqual([result.source.width, result.source.height], [180, 320]);
      }
      if (input === mute) assert.deepEqual([result.source.width, result.source.height], [321, 181]);
      if (input === audio) assert.equal(stream.avg_frame_rate, "30/1");
      else {
        const a = times(input),
          b = times(out);
        assert.equal(a.length, b.length);
        for (let i = 0; i < a.length; i++)
          assert.ok(Math.abs(a[i] - b[i]) < 0.001, `frame ${i}: ${a[i]} vs ${b[i]}`);
      }
      if (input !== mute) {
        const extract = `${input}.m4a`;
        writeFileSync(extract, Buffer.from(result.sound, "base64"));
        assert.equal(hash(input), hash(extract));
        assert.equal(hash(input), hash(out));
      } else assert.equal(dst.streams.length, 1);
      assert.ok(
        Math.abs(
          pixel(out, "0.30") - (input === scene || input === phone ? pixel(input, "0.30") : 0),
        ) < 40,
      );
      assert.ok(pixel(out, "0.75") > 220);
      assert.ok(
        Math.abs(
          pixel(out, "1.75") - (input === scene || input === phone ? pixel(input, "1.75") : 0),
        ) < 40,
      );
    }
  });
});

test("SRT keeps corrected text, timestamps and the 42-character limit", async () => {
  const { saveSubtitles } = await import("../src/engine/save.ts");
  const file = saveSubtitles({
    words: [
      { text: "北京", start: 0.25, end: 0.6 },
      { text: "欢迎你！", start: 0.6, end: 0.89 },
      { text: "a".repeat(100), start: 1, end: 5 },
    ],
  });
  const srt = await file.text();
  assert.match(srt, /00:00:00,250 --> 00:00:00,890\r\n北京欢迎你！/);
  assert.ok(srt.split("\r\n").every((line) => line.length <= 42));
  assert.equal(srt.match(/a/g).length, 100);
});
