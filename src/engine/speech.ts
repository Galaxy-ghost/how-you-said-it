import type { HeardWord } from "../score.ts";
import { SAMPLE_RATE } from "./voice.ts";

type Span = { start: number; end: number };
const step = 512 / SAMPLE_RATE;

// Silero sees 32 ms at a time. Keep enough context around consonants without
// admitting whole stretches of music between phrases.
export function phrases(scores: number[], duration: number) {
  const spans: Span[] = [];
  let first = -1;
  let last = -1;
  for (let i = 0; i <= scores.length; i++) {
    if (scores[i] > 0.5 && first < 0) first = i;
    if (first < 0) continue;
    if (scores[i] > 0.23) last = i;
    if (i - last < 10 && i < scores.length) continue;
    if (last - first >= 2)
      spans.push({
        start: Math.max(0, first * step - 0.18),
        end: Math.min(duration, (last + 1) * step + 0.14),
      });
    first = -1;
  }
  return spans;
}

export function pieces(samples: Float32Array, spans: Span[]) {
  const result: Span[] = [];
  for (const span of spans) {
    const prev = result.at(-1);
    let start = span.start;
    if (prev && start - prev.end < 2 && span.end - prev.start <= 28) {
      prev.end = span.end;
      continue;
    }
    // Continuous speech has no natural pause. Prefer a quiet 40 ms window.
    while (span.end - start > 28) {
      let quiet = Infinity;
      let cut = start + 24;
      for (let t = start + 20; t < start + 27.97; t += 0.02) {
        const j = Math.round(t * SAMPLE_RATE);
        let energy = 0;
        for (let k = j - 320; k < j + 320; k++) energy += samples[k] ** 2;
        if (energy < quiet) {
          quiet = energy;
          cut = t;
        }
      }
      result.push({ start, end: cut });
      start = cut;
    }
    result.push({ start, end: span.end });
  }
  return result;
}

type Chunk = { text: string; timestamp: [number, number] };
export function align(chunks: Chunk[], piece: Span, spans: Span[]) {
  const words: HeardWord[] = [];
  for (const {
    text,
    timestamp: [a, b],
  } of chunks) {
    const start = piece.start + a;
    const end = Math.min(piece.end, piece.start + b);
    if (
      a == null ||
      b == null ||
      a < 0 ||
      piece.start + b > piece.end + 0.5 ||
      start >= end ||
      !text.trim() ||
      text.includes("\ufffd")
    )
      continue;
    const overlap = spans.find((s) => s.end > start && s.start < end);
    if (!overlap) continue;
    const from = Math.max(start, overlap.start);
    const to = Math.min(end, overlap.end);
    if (to - from < 0.02 || to - from < (end - start) * 0.4) continue;
    const prev = words.at(-1);
    if (prev && /^\p{P}+$/u.test(text.trim())) {
      prev.text += text.trim();
      prev.end = to;
    } else words.push({ text: text.trim(), start: from, end: to });
  }
  return groupCharacters(words);
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
function groupCharacters(words: HeardWord[]) {
  const groups: HeardWord[] = [];
  let i = 0;
  while (i < words.length) {
    if (!cjk.test(words[i].text)) {
      groups.push(words[i++]);
      continue;
    }
    let end = i + 1;
    while (
      end < words.length &&
      cjk.test(words[end].text) &&
      words[end].start - words[end - 1].end < 0.3
    )
      end++;
    const text = words
      .slice(i, end)
      .map((word) => word.text)
      .join("");
    const locale = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "ja" : "zh";
    const segments = new Intl.Segmenter(locale, { granularity: "word" }).segment(text);
    let offset = 0;
    for (const { index, segment } of segments) {
      if (offset >= index + segment.length) continue;
      const group = { ...words[i++] };
      offset += group.text.length;
      while (i < end && offset < index + segment.length) {
        group.text += words[i].text;
        group.end = words[i].end;
        offset += words[i++].text.length;
      }
      groups.push(group);
    }
  }
  return groups;
}
