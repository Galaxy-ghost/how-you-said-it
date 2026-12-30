import assert from "node:assert/strict";
import test from "node:test";
import { browser } from "./browser.mjs";

test("Whisper hears the scene once, skips silence and releases on cancel", { timeout: 90000 }, () =>
  browser(async (page) => {
    const result = await page.evaluate(async () => {
      const { listen } = await import("/src/engine/listen.ts");
      const { openSource } = await import("/src/engine/source.ts");
      const { readSamples } = await import("/src/engine/samples.ts");
      const file = new File(
        [await (await fetch("/.audit/design/shared/scene.mp4")).blob()],
        "scene.mp4",
      );
      const source = await openSource(file);
      if (source.reason) throw new Error(source.reason);
      const samples = await readSamples(source);
      const silence = await listen(new Float32Array(64000));
      const controller = new AbortController();
      const aborted = listen(samples, { signal: controller.signal }).catch((e) => e.name);
      controller.abort();
      const parts = [];
      let bytes = 0;
      const { rememberCorrection } = await import("/src/engine/corrections.ts");
      rememberCorrection({ heard: "barbara", text: "Barbra" });
      const take = await listen(samples, {
        onProgress: (event) => {
          if (event.stage === "listen") parts.push(event);
          else bytes = Math.max(bytes, event.loaded);
        },
      });
      const { measure } = await import("/src/engine/voice.ts");
      const whole = measure(
        samples,
        parts.flatMap((p) => p.words),
      );
      return {
        sameAnalysis:
          whole.duration === take.duration &&
          whole.medianHz === take.medianHz &&
          whole.envelope.every((v, i) => v === take.envelope[i]) &&
          whole.words.every(
            (w, i) =>
              w.force === take.words[i].force &&
              w.pitch.every((v, j) => v === take.words[i].pitch[j]),
          ),
        cancel: await aborted,
        silent: silence.words.length,
        parts,
        bytes,
        words: take.words,
        duration: take.duration,
      };
    });
    assert.equal(result.silent, 0);
    assert.ok(result.sameAnalysis);
    assert.equal(result.cancel, "AbortError");
    assert.ok(result.bytes > 1000000);
    assert.equal(result.parts.at(-1).seconds, result.duration);
    assert.deepEqual(
      result.parts.flatMap((p) => p.words.map((w) => w.text)),
      result.words.map((w) => w.heard),
    );
    const words = result.words;
    console.log(words.map((w) => w.text).join(" "));
    assert.equal(words.filter((w) => /Barbra/i.test(w.text)).length, 2);
    assert.equal(words.filter((w) => /Johnny/i.test(w.text)).length, 1);
    for (const word of words) {
      if (/^(child|Barbara|Johnny|afraid|now|Stop)\b/i.test(word.heard))
        assert.ok(word.force >= 0.5, word.heard);
    }
    assert.ok(words.length > 42 && words.length < 60);
    assert.ok(
      words.every(
        (w, i) =>
          w.end > w.start &&
          w.end <= result.duration &&
          (w.start < 8.2 || w.start > 12) &&
          (!i || words[i - 1].end <= w.start),
      ),
    );
  }),
);

test("CJK units, quiet cuts, speech gaps and out-of-range words", async () => {
  const { align, pieces } = await import("../src/engine/speech.ts");
  const span = { start: 0, end: 4 };
  const chunks = ["北", "京", "欢", "迎", "你"].map((text, i) => ({
    text,
    timestamp: [i * 0.2, (i + 1) * 0.2],
  }));
  chunks.push(
    { text: "ghost", timestamp: [2, 3] },
    { text: "end", timestamp: [3, 14] },
    { text: "zero", timestamp: [3, 3] },
  );
  assert.deepEqual(
    align(chunks, span, [
      { start: 0, end: 1 },
      { start: 3, end: 4 },
    ]).map((w) => w.text),
    ["北京", "欢迎", "你"],
  );
  const samples = new Float32Array(42 * 16000).fill(0.2);
  samples.fill(0, 25 * 16000, 26 * 16000);
  const cut = pieces(samples, [{ start: 0, end: 42 }]);
  assert.ok(cut[0].end >= 25 && cut[0].end < 26);
  assert.equal(cut[0].end, cut[1].start);
});

test("the speech worker requests a bounded slice of a two-hour recording", () =>
  browser(async (page) => {
    const first = await page.evaluate(async () => {
      const worker = new Worker("/src/engine/listen.worker.ts", { type: "module" });
      try {
        const message = new Promise((resolve, reject) => {
          worker.onmessage = (e) => resolve(e.data);
          worker.onerror = (e) => reject(new Error(e.message));
        });
        worker.postMessage({ length: 7200 * 16000 });
        return await message;
      } finally {
        worker.terminate();
      }
    });
    assert.equal(first.stage, "read");
    assert.equal(first.start, 0);
    assert.ok(first.end > 0 && first.end <= 30 * 16000);
  }));
