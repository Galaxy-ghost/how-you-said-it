import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { measure } from "../src/engine/voice.ts";

test("steady notes stay level and a 30 dB change is clear", () => {
  const note = Float32Array.from({ length: 32000 }, (_, i) => 0.1 * Math.sin((i * Math.PI) / 40));
  const words = [
    { text: "你", start: 0.1, end: 0.9 },
    { text: "好", start: 1.1, end: 1.9 },
  ];
  const flat = measure(note, words);
  assert.ok(Math.abs(flat.medianHz - 200) < 1);
  assert.ok(flat.words.every((w) => Math.abs(w.force - 0.5) < 0.01));
  const evenEnglish = measure(note, [
    { ...words[0], text: "the" },
    { ...words[1], text: "morning" },
  ]);
  assert.ok(evenEnglish.words.every((w) => Math.abs(w.force - 0.5) < 0.01));
  const dynamic = measure(
    note.map((v, i) => v * 10 ** ((i < 16000 ? -18 : 12) / 20)),
    words,
  );
  assert.ok(dynamic.words[1].force - dynamic.words[0].force > 0.75);
  const silent = measure(new Float32Array(32000), words);
  assert.equal(silent.medianHz, null);
  assert.ok(silent.words.every((w) => w.pitch.every((p) => p === null)));
});

test("scene emphasis follows the speaker and pitch doesn't jump octaves", () => {
  const path = process.env.SCENE_DIR ?? ".audit/design/shared";
  const data = execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      `${path}/scene.mp4`,
      "-ar",
      "16000",
      "-ac",
      "1",
      "-f",
      "f32le",
      "-",
    ],
    { maxBuffer: 4000000 },
  );
  const samples = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const reference = JSON.parse(readFileSync(`${path}/scene.json`));
  const take = measure(samples, reference.words);
  for (const word of take.words) {
    assert.equal(word.loud.length, 12);
    assert.equal(word.pitch.length, 12);
    const notes = word.pitch.filter((n) => n !== null);
    for (let i = 1; i < notes.length; i++) assert.ok(Math.abs(notes[i] - notes[i - 1]) < 7);
    if (/^(child|Barbara|afraid|Johnny|now|Stop)\b/i.test(word.text))
      assert.ok(word.force >= 0.5, word.text);
    if (/^(of|it|to|used|I)\b/i.test(word.text)) assert.ok(word.force < 0.5, word.text);
  }
  const sorted = take.words.toSorted((a, b) => b.force - a.force);
  for (const list of [sorted.slice(0, 10), sorted.slice(-10).reverse()])
    console.log(list.map((w) => `${w.text}@${w.start}`).join(" "));
});
