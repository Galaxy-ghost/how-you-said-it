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
          return {
            source,
            voiced: samples.some((v) => v > 0.001),
            level: levels.some((s) => s.level > 0.001 && Math.abs(s.pitch - 220) < 5),
            active: mic.stream.active,
          };
        }, camera);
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
