import { ENVELOPE_HZ, type HeardWord, SAMPLES_PER_WORD, type Take } from "../score.ts";

export const SAMPLE_RATE = 16000;
const hop = SAMPLE_RATE / ENVELOPE_HZ;
export const PITCH_MARGIN = 2 * hop;
const weak = new Set(
  "a an the of to it for in on at is be i and or me my he she we us them they that this was were you your you're they're i'm it's one there here like as so do did well used".split(
    " ",
  ),
);

export function isWeak(text: string) {
  return weak.has(text.toLowerCase().replace(/[^a-z']/g, ""));
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2
    ? values[middle]
    : ((values[middle - 1] ?? 0) + (values[middle] ?? 0)) / 2;
}

// YIN on a 4 kHz signal. A fixed overlap keeps long periods comparable with short ones.
export function pitchHz(frame: Float32Array): number | null {
  const n = Math.floor(frame.length / 4);
  const x = new Float32Array(n);
  let power = 0;
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    x[i] = (frame[j] + frame[j + 1] + frame[j + 2] + frame[j + 3]) / 4;
    power += x[i] * x[i];
  }
  if (power < n * 1e-7 || n < 120) return null;
  const cost = new Float32Array(60);
  let sum = 0;
  let best = 10;
  for (let lag = 1; lag < 60; lag++) {
    let difference = 0;
    for (let j = 0; j < n - 60; j++) {
      const d = x[j] - x[j + lag];
      difference += d * d;
    }
    sum += difference;
    if (!sum) return null;
    cost[lag] = (lag * difference) / sum;
    if (lag <= 10) continue;
    if (cost[lag - 1] < 0.16 && cost[lag] >= cost[lag - 1]) {
      best = lag - 1;
      break;
    }
    if (lag < 59 && cost[lag] < cost[best]) best = lag;
  }
  if (cost[best] > 0.3) return null;
  const curvature = cost[best - 1] + cost[best + 1] - 2 * cost[best];
  const adjustment = curvature > 0 ? (cost[best - 1] - cost[best + 1]) / (2 * curvature) : 0;
  return 4000 / (best + Math.max(-0.5, Math.min(0.5, adjustment)));
}

export function voiceAnalysis(length: number) {
  const frames = Math.ceil(length / hop);
  const envelope = new Float32Array(frames);
  const band = new Float32Array(frames);
  const hz = new Float32Array(frames);
  let slow = 0,
    fast = 0;
  // Read two extra hops on each side for pitch, but filter each sample only once.
  function add(samples: Float32Array, start: number, end: number) {
    const offset = Math.max(0, start - PITCH_MARGIN);
    for (let i = start / hop; i * hop < end; i++) {
      const a = i * hop - offset;
      let power = 0;
      let energy = 0;
      for (let j = a; j < Math.min(samples.length, a + hop); j++) {
        const v = samples[j];
        power += v * v;
        // Difference of low passes near 500 Hz and 4 kHz.
        slow += 0.178 * (v - slow);
        fast += 0.792 * (v - fast);
        energy += (fast - slow) ** 2;
      }
      band[i] = energy;
      envelope[i] = 10 * Math.log10(power / hop + 1e-12);
      if (envelope[i] > -65)
        hz[i] =
          pitchHz(samples.subarray(Math.max(0, a - PITCH_MARGIN), a + hop + PITCH_MARGIN)) ?? 0;
    }
  }
  function finish(heard: HeardWord[]): Take {
    const voiced = Array.from(hz).filter(Boolean);
    const medianHz = median(voiced) || null;
    const sorted = envelope.slice().sort();
    const ceiling = Math.max(-50, sorted[Math.floor(frames * 0.99)] ?? 0);
    for (let i = 0; i < frames; i++)
      envelope[i] = Math.min(1, Math.max(0, 1 + (envelope[i] - ceiling) / 40));
    const speech = sorted.filter((db) => db > ceiling - 35);
    const range = speech.length
      ? speech[Math.floor(0.9 * speech.length)] - speech[Math.floor(0.1 * speech.length)]
      : 0;
    const contrast = Math.min(1, range / 12);
    const words = measureWords(heard, envelope, band, hz, medianHz, contrast);
    return { words, envelope, medianHz, duration: length / SAMPLE_RATE };
  }
  return { add, finish };
}

export function measure(samples: Float32Array, heard: HeardWord[]): Take {
  const analysis = voiceAnalysis(samples.length);
  analysis.add(samples, 0, samples.length);
  return analysis.finish(heard);
}

function emphasis({ text, start, end }: HeardWord, energy: number, notes: number[]) {
  const key = text.toLowerCase().replace(/[^a-z']/g, "");
  const syllables = key.replace(/e$/, "").match(/[aeiouy]+/g)?.length ?? 1;
  const movement = notes.length > 3 ? Math.max(...notes) - Math.min(...notes) : 0;
  const length = Math.log2(Math.max(0.05, Math.min(0.7, (end - start) / syllables)));
  return (
    10 * Math.log10(energy + 1e-9) +
    2 * length +
    0.35 * Math.min(8, movement) -
    (isWeak(text) ? (key.length <= 2 ? 12 : 8) : 0)
  );
}

function measureWords(
  heard: HeardWord[],
  envelope: Float32Array,
  band: Float32Array,
  hz: Float32Array,
  medianHz: number | null,
  contrast: number,
) {
  const words = heard.map(({ text, start, end }, id) => {
    const first = Math.floor(start * ENVELOPE_HZ);
    const last = Math.max(first, Math.ceil(end * ENVELOPE_HZ) - 1);
    let energy = 0;
    for (let i = first; i <= last; i++) energy += band[i] ?? 0;
    const loud: number[] = [];
    const pitch: (number | null)[] = [];
    const notes: number[] = [];
    for (let j = 0; j < SAMPLES_PER_WORD; j++) {
      const i = Math.round(first + ((last - first) * j) / (SAMPLES_PER_WORD - 1));
      loud.push(envelope[i] ?? 0);
      if (!hz[i] || !medianHz) {
        pitch.push(null);
        continue;
      }
      let note = 12 * Math.log2(hz[i] / medianHz);
      const previous = notes.at(-1);
      if (previous !== undefined) note -= 12 * Math.round((note - previous) / 12);
      notes.push(note);
      pitch.push(note);
    }
    return {
      id,
      text,
      heard: text,
      start,
      end,
      loud,
      pitch,
      push: 0,
      force: emphasis({ text, start, end }, energy, notes),
    };
  });
  // A fixed scale preserves small differences in even readings and large differences in shouts.
  const center = median(words.map((w) => w.force));
  for (const word of words)
    word.force = 0.5 + 0.5 * Math.tanh(((word.force - center) * contrast) / 13);
  return words;
}
