import { SAMPLES_PER_WORD, type Take, type Word } from "../score.ts";

export type Correction = { heard: string; text: string };
const common = new Set(
  "there their they're where these those then them this that when what from have were with which some would could should your you're about still like just here comes coming know mean used really well will into also other most been only over every again stop".split(
    " ",
  ),
);

export function key(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’]/gu, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function individual(take: Take, heard: string) {
  if (common.has(heard)) return true;
  if (heard.includes(" ") || Array.from(characters.segment(heard)).length > 4) return false;
  let count = 0,
    total = 0,
    capitalized = false;
  for (const word of take.words) {
    if (!word.heard) continue;
    total++;
    if (key(word.heard) !== heard) continue;
    count++;
    if (/\p{Lu}/u.test(word.heard)) capitalized = true;
  }
  return (!capitalized && /^[a-z']{1,3}$/u.test(heard)) || count >= Math.max(3, total * 0.01);
}

function sound(text: string) {
  return key(text)
    .replace(/[\s'-]/gu, "")
    .replace(/ph/g, "f")
    .replace(/[cq]/g, "k")
    .replace(/z/g, "s")
    .replace(/[aeiouy]+/g, "a")
    .replace(/(.)\1+/gu, "$1");
}

function close(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0;
  while (a[i] === b[i]) i++;
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

function replacement(group: Word[], text: string, nextId: () => number) {
  const first = group[0],
    last = group[group.length - 1];
  const start = first.start,
    duration = last.end - start;
  const parts = text.trim().split(/\s+/u);
  const total = parts.reduce((n, w) => n + Array.from(w).length, 0);
  let offset = 0;
  const ending = last.text.match(/[\p{P}]+$/u)?.[0] ?? "";
  const heard = group
    .map((w) => w.heard)
    .filter(Boolean)
    .join(" ");
  return parts.map((part, i) => {
    const from = start + (duration * offset) / total;
    offset += Array.from(part).length;
    const to = start + (duration * offset) / total;
    const loud: number[] = [],
      pitch: (number | null)[] = [];
    for (let j = 0; j < SAMPLES_PER_WORD; j++) {
      const t = from + ((to - from) * j) / (SAMPLES_PER_WORD - 1);
      const w = group.find((w) => w.end >= t) ?? last;
      const k = Math.round(
        Math.max(0, Math.min(1, (t - w.start) / (w.end - w.start))) * (SAMPLES_PER_WORD - 1),
      );
      loud.push(w.loud[k]);
      pitch.push(w.pitch[k]);
    }
    return {
      ...first,
      ...(!heard && { editedContinuation: true }),
      id: i === 0 ? first.id : nextId(),
      heard: i === 0 ? heard : "",
      text: i === parts.length - 1 && !/\p{P}$/u.test(part) ? part + ending : part,
      start: from,
      end: to,
      loud,
      pitch,
      force: Math.max(...group.map((w) => w.force)),
    };
  });
}

function replace(take: Take, rule: Correction, only: number | undefined) {
  const changedIds: number[] = [];
  const words: Word[] = [];
  let id = take.words.reduce((max, w) => Math.max(max, w.id), -1);
  for (let i = 0; i < take.words.length; ) {
    const current = take.words[i];
    const last = take.words[i + 1];
    const matchPair =
      current.heard &&
      last?.heard &&
      last.id >= 0 &&
      last.start - current.end < 0.45 &&
      key(`${current.heard} ${last.heard}`) === rule.heard;
    if (
      (only !== undefined && current.id !== only) ||
      (!matchPair && key(current.heard) !== rule.heard)
    ) {
      words.push(current);
      i++;
      continue;
    }
    let end = i + (matchPair ? 2 : 1);
    while (current.heard && end < take.words.length) {
      const next = take.words[end];
      if (next.id < 0 || next.heard || "editedContinuation" in next) break;
      end++;
    }
    const before = take.words.slice(i, end);
    if (before.map((w) => w.text).join(" ") === rule.text) {
      words.push(...before);
      i = end;
      continue;
    }
    const after = replacement(before, rule.text, () => ++id);
    changedIds.push(...before.map((w) => w.id), ...after.slice(1).map((w) => w.id));
    words.push(...after);
    i = end;
  }
  return { take: { ...take, words }, changedIds };
}

export function correct(take: Take, wordId: number, newText: string, only = false) {
  const index = take.words.findIndex((w) => w.id === wordId);
  const current = take.words[index],
    next = take.words[index + 1];
  const text = newText.trim();
  if (!current || !text) throw new Error("Choose a word and enter its correction.");
  let heard = key(current.heard);
  if (
    heard &&
    next?.heard &&
    next.start - current.end < 0.45 &&
    !/\s/u.test(text) &&
    !close(sound(heard), sound(text)) &&
    close(sound(heard + next.heard), sound(text))
  ) {
    heard = key(`${current.heard} ${next.heard}`);
  }
  const local = only || !heard || individual(take, heard);
  const rule = { heard, text };
  const result = replace(take, rule, local ? wordId : undefined);
  const changed = new Set(result.changedIds);
  const originalSound = sound(heard);
  const similarIds = take.words
    .filter(
      (w) =>
        w.heard &&
        !changed.has(w.id) &&
        key(w.heard) !== heard &&
        close(sound(w.heard), originalSound),
    )
    .map((w) => w.id);
  return { ...result, similarIds, correction: local ? null : rule };
}

export function applyCorrections(take: Take, rules: Correction[]) {
  return rules
    .filter((rule) => rule.heard && rule.text.trim() && !individual(take, rule.heard))
    .reduce((result, rule) => replace(result, rule, undefined).take, take);
}

const storageKey = "voice-captions.corrections.v1";
export function listCorrections(): Correction[] {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r) => typeof r?.heard === "string" && typeof r?.text === "string" && r.text.trim(),
  );
}

export function rememberCorrection(rule: Correction) {
  if (!rule.heard || common.has(rule.heard) || !rule.text.trim()) return;
  const rest = listCorrections().filter((r) => r.heard !== rule.heard);
  localStorage.setItem(storageKey, JSON.stringify([...rest, rule]));
}

export function forgetCorrection(heard: string) {
  localStorage.setItem(
    storageKey,
    JSON.stringify(listCorrections().filter((r) => r.heard !== key(heard))),
  );
}
