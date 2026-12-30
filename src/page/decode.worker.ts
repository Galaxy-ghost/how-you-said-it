import { readSamples } from "../engine/samples.ts";
import type { Source } from "../engine/source.ts";
import type { Decoded } from "./decode.ts";
import { sounds } from "./sounds.ts";

function levels(audio: Float32Array) {
  const envelope = new Float32Array(Math.ceil(audio.length / 160));
  let peak = -50;
  for (let i = 0; i < envelope.length; i++) {
    let power = 0;
    for (let j = i * 160; j < Math.min(audio.length, i * 160 + 160); j++) power += audio[j] ** 2;
    const db = 10 * Math.log10(power / 160 + 1e-12);
    envelope[i] = db;
    peak = Math.max(peak, db);
  }
  return envelope.map((db) => Math.max(0, 1 + (db - peak) / 40));
}

self.onmessage = async ({ data }: MessageEvent<Source>) => {
  try {
    const audio = await readSamples(data);
    const envelope = levels(audio);
    self.postMessage({ audio, envelope, mouths: sounds(envelope) } satisfies Decoded, {
      transfer: [audio.buffer, envelope.buffer],
    });
  } catch {
    self.postMessage(null);
  }
};
