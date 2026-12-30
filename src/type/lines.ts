import type { Word } from "../score.ts";
import { joined as JOINED, pieces } from "./fonts.ts";
export type Ink = number[];
export type Part = { word: Word; index: number; letters: ReturnType<typeof letters> };
export type Placed = Part & { quiet: number; ink: Ink };
/** `clear` is how low rows may hang over a head: to its brow, or not past its crown. */
export type Plan = {
  sky: boolean;
  clear?: "brow" | "crown";
  front: number;
  until: number;
};
export type Line = {
  words: Placed[];
  start: number;
  end: number;
  nextStart: number;
  exit: number;
  breaks: Placed[][][];
  rows: Placed[][];
  leftward: boolean;
  plans: Plan[];
  cutShort?: boolean;
};
// Words in, score out: which words share a row, when each letter is spoken, how loud and for how long.
const VOWEL = /[AEIOUYÀ-ÅÈ-ÏÒ-ÖÙ-Ý]/;
const SILENT = /[.,;:"“”…。、，]/gu;
const NARROW: Record<string, number> = {
  I: 0.42,
  "!": 0.42,
  "'": 0.3,
  "’": 0.3,
  "-": 0.6,
  J: 0.85,
  L: 0.85,
  M: 1.45,
  W: 1.5,
  N: 1.05,
  1: 0.7,
};
const NORMAL_HOLD = 0.075;
const LONGEST_LINE = 9; // words. More than this is cut at the best pause

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const spelled = (text: string) => text.toUpperCase().replace(SILENT, "");
export const narrow = (letter: string) =>
  NARROW[letter] ?? (JOINED.test(letter) ? letter.length * 0.6 : 1);
export const bare = (text: string) =>
  pieces(spelled(text)).map((c) => ({ text: c, base: narrow(c) }));

/** How hard the word counts: what the voice did, plus what a hand added. */
export const strength = (word: Word) => clamp(word.force + word.push);

/** Share of the land one word asks for. */
export const claim = (force: number) => 0.065 + 0.935 * force ** 1.75;

/** One word as letters with their own time, loudness and pull on the width. */
export function letters(word: Word) {
  const chars = pieces(spelled(word.text)) ?? [];
  const peak = Math.max(0.2, ...word.loud);
  let last = 11;
  while (last > 2 && word.loud[last] < 0.1) last--;
  const spoken = ((word.end - word.start) * (last + 1)) / 12;
  const beats = chars.map((c) => (/[!！?'’-]/.test(c) ? 0.12 : VOWEL.test(c) ? 2.6 : 1));
  const total = beats.reduce((a, b) => a + b, 0);
  const hand = 2 ** (0.9 * word.push);
  let gone = 0;
  return chars.map((text, i) => {
    const from = gone / total,
      hold = (beats[i] / total) * spoken;
    gone += beats[i];
    const middle = (from + beats[i] / total / 2) * (last + 1);
    const loud = Math.min(1, sample(word.loud, middle) / peak) ** 1.6;
    const base = narrow(text);
    const drag = Math.max(0.8, (hold / NORMAL_HOLD) ** 1.1);
    return {
      text,
      start: word.start + from * spoken,
      hold,
      loud,
      base,
      pull: base * (0.7 + 0.3 * loud) * drag * hand,
    };
  });
}

function sample(list: number[], x: number) {
  const i = clamp(Math.floor(x - 0.5), 0, list.length - 1),
    j = Math.min(list.length - 1, i + 1);
  const f = clamp(x - 0.5 - i);
  return list[i] * (1 - f) + list[j] * f;
}

/** Splits words into lines, each line into rows for land of this shape. */
export function phrases(words: Word[]) {
  const lines = sentences(words)
    .flatMap(shorter)
    .map((set, i, all): Line => {
      const start = set[0].word.start,
        end = set[set.length - 1].word.end,
        nextStart = all[i + 1]?.[0].word.start ?? Infinity;
      const read = Math.max(end + 0.2, set[set.length - 1].word.start + 0.55);
      return {
        words: set,
        start,
        end,
        nextStart,
        exit: Math.min(end + 1.15, nextStart + 0.35, Math.max(nextStart - 0.05, read)),
        breaks: [],
        rows: [],
        plans: [],
        leftward: set.some((w) => leftward(w.word.text)),
      };
    });
  inks(lines);
  return lines;
}

export function breakLine(line: Line, aspect: number): Line {
  const words = line.words.map((w) =>
    w.word.push
      ? { ...w, word: { ...w.word, push: 0 }, letters: letters({ ...w.word, push: 0 }) }
      : w,
  );
  const breaks = ways(words, aspect);
  return { ...line, words, breaks, rows: breaks[0] };
}

/** Read from right to left. */
export const leftward = (text: string) => /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);

function sentences(words: Word[]) {
  const out: Placed[][] = [];
  words.forEach((word, index) => {
    const before = words[index - 1];
    if (!before || /[.!?！。？]$/.test(before.text) || word.start - before.end > 0.6) out.push([]);
    const set = letters(word),
      last = set.at(-1);
    out[out.length - 1].push({
      ink: word.id < 0 ? PAPER : INKS[2],
      word,
      index,
      letters: set,
      quiet: last ? last.start + last.hold : word.end,
    });
  });
  return out;
}

// People who talk without a full stop still need to breathe. Cut at the longest pause near the middle, a comma counts as a long one.
function shorter(set: Placed[]): Placed[][] {
  if (set.length <= LONGEST_LINE) return [set];
  let best = 0,
    most = -Infinity;
  for (let i = 2; i < set.length - 1; i++) {
    const a = set[i - 1].word,
      off = Math.abs(i / set.length - 0.5);
    const worth = set[i].word.start - a.end + (/[,;:，、]$/.test(a.text) ? 0.4 : 0) - off * 0.5;
    if (worth > most) {
      most = worth;
      best = i;
    }
  }
  return [...shorter(set.slice(0, best)), ...shorter(set.slice(best))];
}

// Low voice is hot, high voice is cold. Five flat inks, no blends.
export const INKS = ["#ff3b14", "#ff6f4f", "#ff9fb4", "#e6c3ff", "#c4e4ff"].map(rgb);
export function rgb(hex: string) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}
export const PAPER = rgb("#f3eee4");
export const css = (ink: Ink) => `rgb(${ink.map((v) => Math.round(v * 255))})`;

export function pitchOf(word: Word) {
  const heard = word.pitch.filter((p) => p != null).sort((a, b) => a - b);
  return heard.length ? heard[heard.length >> 1] : null;
}

// Most of the colour belongs to the line, so a sentence holds together. The rest belongs to the word.
// An even voice is spread out, so that small turns still show. A wide one is left as it is.
function inks(lines: Line[]) {
  const words: { word: Placed; note: number }[] = [];
  for (const line of lines) {
    const heard = line.words.map((w) => pitchOf(w.word)).filter((p) => p != null);
    if (!heard.length) continue;
    const middle = heard.reduce((a, p) => a + p, 0) / heard.length;
    for (const word of line.words.filter((w) => w.word.id >= 0))
      words.push({ word, note: middle * 0.6 + (pitchOf(word.word) ?? middle) * 0.4 });
  }
  if (!words.length) return;
  const sorted = words.map((w) => w.note).sort((a, b) => a - b),
    center = sorted[sorted.length >> 1];
  const spread = Math.sqrt(words.reduce((a, w) => a + (w.note - center) ** 2, 0) / words.length);
  const wider = clamp(4.5 / Math.max(spread, 0.1), 1, 2);
  for (const { word, note } of words) word.ink = INKS[inkOf((note - center) * wider)];
}
const inkOf = (note: number) => [-4.5, -1.2, 3, 7].filter((edge) => note >= edge).length;

// The land may turn out narrow beside a body, as wide as the frame, or low under a chin and above a head.
function ways(words: Placed[], aspect: number) {
  const found = new Map<string, Placed[][]>();
  for (const shape of [1, 2.4, 0.6, 5]) {
    const rows = chooseRows(words, aspect * shape);
    const key = rows.map((r) => r.length).join();
    if (!found.has(key)) found.set(key, rows);
  }
  return [...found.values()];
}

// Rows are chosen from the voice alone. What a hand adds never moves a word to another row.
function chooseRows(words: Placed[], aspect: number) {
  const n = words.length;
  if (n === 1) return [words];
  let best = null;
  for (let cut = 0; cut < 1 << (n - 1); cut++) {
    const rows = [[words[0]]];
    for (let i = 1; i < n; i++)
      cut & (1 << (i - 1)) ? rows.push([words[i]]) : rows[rows.length - 1].push(words[i]);
    if (rows.length > (aspect < 0.8 ? 7 : 5)) continue;
    const claims = rows.map((r) => Math.max(...r.map((w) => claim(w.word.force))));
    const total = Math.max(
      1,
      claims.reduce((a, b) => a + b, 0),
    );
    let cost = 0;
    rows.forEach((row, i) => {
      const width =
        row.reduce((a, w) => a + w.letters.reduce((b, l) => b + l.base, 0), 0) +
        (row.length - 1) * 0.35;
      const shape = Math.log(aspect / width / (claims[i] / total) / 0.75);
      const mean = row.reduce((a, w) => a + w.word.force, 0) / row.length;
      const small = row.length === 1 && width < 2.6 && mean < 0.5 ? 1.6 : 0;
      const crowded = row.length > 1 && row.some((w) => w.word.end - w.word.start > 0.8) ? 1.4 : 0;
      cost +=
        small +
        crowded +
        shape * shape +
        9 * row.reduce((a, w) => a + (w.word.force - mean) ** 2, 0);
    });
    cost += rows.length * 0.12;
    if (!best || cost < best.cost) best = { cost, rows };
  }
  return best?.rows ?? [words];
}

/** Every word of the film in one frame. */
export function posterRows(words: Word[], aspect: number) {
  const all = words.map((word, index) => ({ word, index, letters: letters(word) }));
  const size = (w: Part) => w.letters.reduce((a, l) => a + l.base, 0) + 0.4;
  const total = all.reduce((a, w) => a + size(w), 0);
  const count = Math.max(3, Math.round(Math.sqrt((total * 0.62) / aspect)));
  const want = total / count;
  const best = [{ cost: 0, from: 0 }];
  for (let j = 1; j <= all.length; j++) {
    best[j] = { cost: Infinity, from: 0 };
    let sum = 0;
    for (let i = j - 1; i >= 0; i--) {
      sum += size(all[i]);
      if (sum > want * 2 && j - i > 1) break;
      const row = all.slice(i, j),
        mean = row.reduce((a, w) => a + strength(w.word), 0) / row.length;
      const cost =
        best[i].cost +
        ((sum - want * (1.25 - 0.6 * mean)) / want) ** 2 +
        0.9 * row.reduce((a, w) => a + (strength(w.word) - mean) ** 2, 0);
      if (cost < best[j].cost) best[j] = { cost, from: i };
    }
  }
  const rows = [];
  for (let j = all.length; j > 0; j = best[j].from) rows.unshift(all.slice(best[j].from, j));
  return rows;
}
