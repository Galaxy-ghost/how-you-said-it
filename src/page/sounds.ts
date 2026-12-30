import type { Word } from "../score.ts";
import type { Syllable } from "../type/land.ts";
import { INKS, PAPER } from "../type/lines.ts";
import type { Level } from "./state.ts";

type Sound = Syllable & { hz: number[]; shape: number[]; pitch: number };
export const loudness = (rms: number) =>
  Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 50) / 40));

/** samples: [{ t, v, hz }]. Pure, so a frame can ask for it again at any time. */
export function syllables(samples: Level[]) {
  const out: Sound[] = [];
  let s: Sound | null = null,
    v = 0,
    dip = 1;
  for (const p of samples) {
    v += (p.v - v) * 0.55;
    if (!s) {
      if (v > 0.17) {
        s = { start: p.t, end: p.t, peak: v, open: true, hz: [], shape: [], pitch: 0, ink: PAPER };
        dip = 1;
        out.push(s);
      }
    } else {
      dip = Math.min(dip, v < s.peak * 0.72 ? v : 1);
      if (v < 0.11) {
        s.open = false;
        s = null;
        continue;
      }
      if (dip < 1 && v > dip + 0.14 && p.t - s.start > 0.1) {
        s.open = false;
        s = { start: p.t, end: p.t, peak: v, open: true, hz: [], shape: [], pitch: 0, ink: PAPER };
        dip = 1;
        out.push(s);
      }
      s.end = p.t;
      s.peak = Math.max(s.peak, v);
      s.shape.push(v);
      if (p.hz) s.hz.push(p.hz);
    }
  }
  const heard = out.flatMap((x) => x.hz).sort((a, b) => a - b);
  const middle = heard[heard.length >> 1] || 180;
  for (const x of out) {
    const hz = x.hz.length ? [...x.hz].sort((a, b) => a - b)[x.hz.length >> 1] : middle;
    x.pitch = 12 * Math.log2(hz / middle);
    x.ink = INKS[x.pitch < -3 ? 0 : x.pitch < -1 ? 1 : x.pitch < 1.5 ? 2 : x.pitch < 4 ? 3 : 4];
  }
  return out.filter((x) => x.open || x.end - x.start > 0.03);
}

export function sounds(envelope: Float32Array): Word[] {
  const levels = Array.from(envelope, (v, i) => ({ v, t: i / 100, hz: null }));
  return syllables(levels).map((s, i) => ({
    id: -i - 1,
    text: "O",
    heard: "",
    start: s.start,
    end: Math.max(s.end, s.start + 0.1),
    force: s.peak ** 2.2,
    push: 0,
    loud: Array.from(
      { length: 12 },
      (_, k) => s.shape[Math.floor((k * s.shape.length) / 12)] ?? 0.5,
    ),
    pitch: Array(12).fill(null),
  }));
}
