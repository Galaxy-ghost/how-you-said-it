import assert from "node:assert/strict";
import test from "node:test";
import { applyCorrections, correct } from "../src/engine/corrections.ts";
import { measure } from "../src/engine/voice.ts";
import { browser } from "./browser.mjs";

const take = (...words) =>
  measure(
    new Float32Array(16000 * words.length),
    words.map((text, start) => ({ text, start, end: start + 1 })),
  );
test("names repeat, suggestions wait, and common words stay local", () => {
  const original = take("Kaden", "Cayden", "Kaden!", "there", "there");
  const result = correct(original, 0, "Kayden");
  assert.deepEqual(result.changedIds, [0, 2]);
  assert.deepEqual(result.similarIds, [1]);
  assert.deepEqual(
    result.take.words.map((w) => w.text),
    ["Kayden", "Cayden", "Kayden!", "there", "there"],
  );
  assert.equal(original.words[0].text, "Kaden");
  const local = correct(original, 3, "their");
  assert.deepEqual(local.changedIds, [3]);
  assert.equal(local.correction, null);
});

test("names join and split without losing the time or original hearing", () => {
  const original = take("Kaden", "so", "Kaden", "so!");
  const join = correct(original, 0, "Kadenzo");
  assert.deepEqual(
    join.take.words.map((w) => w.text),
    ["Kadenzo", "Kadenzo!"],
  );
  assert.equal(join.take.words[0].end, 2);
  assert.deepEqual(applyCorrections(original, [join.correction]), join.take);
  const split = correct(take("Kadenzo"), 0, "Kaden Zo");
  assert.equal(split.take.words.length, 2);
  assert.equal(split.take.words[1].start, split.take.words[0].end);
  assert.equal(split.take.words[1].end, 1);
  assert.equal(split.take.words[0].heard, "Kadenzo");
  assert.equal(correct(split.take, 0, "Kadenzo").take.words.length, 1);
});

test("editing the last recognized word leaves the pending sounds in place", () => {
  const original = take("Barbara", "O", "O");
  for (const w of original.words.slice(1)) {
    w.heard = "";
    w.id = -w.id;
  }
  const result = correct(original, 0, "Barbra");
  assert.deepEqual(result.take.words.slice(1), original.words.slice(1));
  assert.equal(result.take.words[0].end, 1);
});

test("browser remembers and forgets a correction across reloads", () =>
  browser(async (page) => {
    await page.evaluate(async () => {
      const c = await import("/src/engine/corrections.ts");
      c.rememberCorrection({ heard: "kaden", text: "Kayden" });
    });
    await page.reload();
    const names = await page.evaluate(async () => {
      const c = await import("/src/engine/corrections.ts");
      const before = c.listCorrections();
      c.forgetCorrection("Kaden");
      return [before, c.listCorrections()];
    });
    assert.deepEqual(names, [[{ heard: "kaden", text: "Kayden" }], []]);
  }));
