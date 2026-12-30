import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { browser } from "./browser.mjs";

test("Chromium records a 220 Hz input, with and without a camera, then releases the devices", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "caption-mic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tone = join(dir, "tone.wav");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=220:duration=5:sample_rate=48000",
    tone,
  ]);
  await browser(
    async (page) => {
      for (const camera of [false, true]) {
        const result = await page.evaluate(async (camera) => {
          const { startMic } = await import("/src/engine/mic.ts");
          const { openSource } = await import("/src/engine/source.ts");
          const { readSamples } = await import("/src/engine/samples.ts");
          const { saveVideo } = await import("/src/engine/save.ts");
          const { measure } = await import("/src/engine/voice.ts");
          const levels = [];
          const mic = await startMic({
            camera,
            onLevel: (level, pitch) => levels.push({ level, pitch }),
          });
          await new Promise((resolve) => setTimeout(resolve, 1250));
          const file = await mic.stop();
          const source = await openSource(file);
          if (source.reason) throw new Error(source.reason);
          const samples = await readSamples(source);
          const canvas = new OffscreenCanvas(1, 1);
          const video = await saveVideo(
            source,
            measure(samples, []),
            {
              canvas,
              resize(w, h) {
                canvas.width = w;
                canvas.height = h;
              },
              draw(_t, frame) {
                const context = canvas.getContext("2d");
                if (frame) context.drawImage(frame, 0, 0);
                else context.fillRect(0, 0, canvas.width, canvas.height);
              },
            },
            { size: { width: 145, height: 257 } },
          );
          const saved = await openSource(video);
          const decoded = await readSamples(saved);
          return {
            source,
            saved,
            audible: decoded.some((v) => v > 0.001),
            voiced: samples.some((v) => v > 0.001),
            level: levels.some((s) => s.level > 0.001 && Math.abs(s.pitch - 220) < 5),
            active: mic.stream.active,
          };
        }, camera);
        assert.equal(result.source.audioCodec, "opus");
        assert.equal(result.saved.audioCodec, "aac");
        assert.equal(result.saved.reason, null);
        assert.ok(result.audible);
        assert.deepEqual([result.saved.width, result.saved.height], [144, 256]);
        assert.ok(Math.abs(result.saved.duration - result.source.duration) < 0.08);
        assert.equal(result.source.hasVideo, camera);
        assert.equal(result.source.hasAudio, true);
        assert.ok(result.voiced && result.level && !result.active);
      }
    },
    [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${tone}`,
    ],
  );
});
