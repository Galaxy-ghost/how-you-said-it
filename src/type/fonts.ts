// Painter contract: await loadLetters(text, { language, signal }), then use letters.
// For concurrent takes use lettersFor(language). Metrics live on letters.glyph(text).
// stemRange(face, aspect, text) takes the cell text in both stroke and loneStroke.
// writeLetter and traceLetter are unchanged. Use pieces(text) in score after spelling,
// so joined scripts keep whole runs, and reverse rows only for Arabic and Hebrew.
import { Face, type Letters, openO } from "./glyphs.ts";

export type { Letters } from "./glyphs.ts";

type Options = { signal?: AbortSignal; language?: string };
type HB = typeof import("../../public/fonts/harfbuzz/index.mjs");

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const joinedScripts = [
  "Arabic",
  "Devanagari",
  "Bengali",
  "Gurmukhi",
  "Mongolian",
  "Myanmar",
  "Khmer",
  "Lao",
  "Thai",
  "Tibetan",
  "Sinhala",
];
export const joined = new RegExp(
  joinedScripts.map((name) => `(\\p{Script=${name}})`).join("|"),
  "u",
);

/** Keep marks on their bases and join cursive strokes and headlines across the word. */
export function pieces(text: string) {
  const cells: string[] = [];
  let previous = -1;
  for (const { segment } of graphemes.segment(text)) {
    const script = joined.exec(segment)?.slice(1).findIndex(Boolean) ?? -1;
    if (script >= 0 && script === previous) cells[cells.length - 1] += segment;
    else cells.push(segment);
    previous = script;
  }
  return cells;
}

const faces = new Map<string, Face>();
const files = new Map<string, string[]>();
const shared = new Map<string, Promise<void>>();
const bySignal = new WeakMap<AbortSignal, Map<string, Promise<void>>>();
let region = "SC";

function regionFor(language: string | undefined, text: string) {
  const name = language?.toLowerCase() ?? "";
  if (/^(ja\b|japanese)/.test(name)) return "JP";
  if (/^(ko\b|korean)/.test(name)) return "KR";
  if (/^(zh[-_](hant|tw|hk|mo)|yue|cantonese|traditional)/.test(name)) return "TC";
  if (/^(zh\b|chinese)/.test(name)) return "SC";
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "JP";
  if (/\p{Script=Hangul}/u.test(text)) return "KR";
  if (/\p{Script=Han}/u.test(text)) return "SC";
  return region;
}

// Preserve compatibility ideographs with their own shapes, e.g. Japanese names.
function compose(text: string) {
  if (/\p{Script=Han}/u.test(text)) return text;
  return text.normalize();
}

function fileFor(cell: string, preferred: string) {
  if (/[\ufffc\ufffd]/u.test(cell)) return;
  if (/^[ -~]$/.test(cell)) return "Anybody";
  const characters = [...cell].filter((c) => !/\p{Default_Ignorable_Code_Point}/u.test(c));
  const candidates = files.get(characters[0]);
  if (!candidates) return;
  if (characters.length === 1)
    return candidates.find((name) => name.startsWith(preferred)) ?? candidates[0];
  return candidates.find((name) => characters.every((c) => files.get(c)?.includes(name)));
}

function plan(name: string) {
  const weights = [100, 900];
  const widths = [62.5, 81, 100];
  if (name.includes("-")) return { weights, widths: [100, 100, 100], full: "国", stem: "一" };
  if (name === "Anybody" || name === "RobotoFlex")
    return { weights, widths: [50, 100, 150], full: "H", stem: "I" };
  if (name === "NotoSansArabic") return { weights, widths, full: "ا", stem: "ا" };
  if (name === "NotoSansDevanagari") return { weights, widths, full: "।", stem: "।" };
  if (name === "NotoSerifTibetan" || name === "NotoSansMongolian")
    return { weights, widths: [100, 100, 100], full: "H", stem: "|" };
  return { weights, widths, full: "H", stem: "l" };
}

function asset(name: string) {
  return new URL(`${import.meta.env.BASE_URL}fonts/${name}`, document.baseURI).href;
}

async function download(name: string, signal: AbortSignal | undefined) {
  const response = await fetch(asset(name), { signal });
  if (!response.ok) throw new Error(`${name} ${response.status}`);
  return response;
}

async function read(name: string, signal: AbortSignal | undefined) {
  if (name === "index") {
    const index: Record<string, string> = await (await download("index.json", signal)).json();
    if (files.size) return;
    for (const [file, characters] of Object.entries(index)) {
      for (const c of characters) {
        const available = files.get(c);
        if (available) available.push(file);
        else files.set(c, [file]);
      }
    }
    return;
  }
  const url = asset("harfbuzz/index.mjs");
  const [hb, data] = await Promise.all([
    import(/* @vite-ignore */ url) as Promise<HB>,
    download(`${name}.ttf`, signal).then((response) => response.arrayBuffer()),
  ]);
  signal?.throwIfAborted();
  if (!faces.has(name)) faces.set(name, new Face(hb, data, plan(name)));
}

function load(name: string, signal: AbortSignal | undefined) {
  if (name === "index" ? files.size : faces.has(name)) return;
  // A cancelled take must not abort another take's downloads.
  const requests = signal ? (bySignal.get(signal) ?? new Map<string, Promise<void>>()) : shared;
  if (signal) bySignal.set(signal, requests);
  let request = requests.get(name);
  if (!request) {
    request = read(name, signal).finally(() => requests.delete(name));
    requests.set(name, request);
  }
  return request;
}

/** Fetch only local files, never putting the words in a URL. Unknown letters use O. */
export async function loadLetters(text: string, options?: Options): Promise<void> {
  const signal = options?.signal;
  signal?.throwIfAborted();
  const preferred = regionFor(options?.language, text);
  const basic = /^[\x20-\x7e\s]*$/.test(text);
  await Promise.all([load("Anybody", signal), basic ? undefined : load("index", signal)]);
  if (basic) return;
  const names = new Set<string>();
  // Screen labels and the score are uppercased. A capital can live in another file.
  const cells = new Set(pieces(text));
  for (const cell of cells) {
    if (/^\s+$/.test(cell)) continue;
    for (const form of [cell, cell.toUpperCase()]) {
      const name = fileFor(compose(form), preferred);
      if (name && !faces.has(name)) names.add(name);
    }
  }
  const queue = names.values();
  async function next() {
    for (const name of queue) {
      signal?.throwIfAborted();
      await load(name, signal);
    }
  }
  await Promise.all(Array.from({ length: Math.min(names.size, 4) }, next));
  signal?.throwIfAborted();
  region = preferred;
}

function glyph(text: string, preferred: string) {
  const cell = compose(text);
  const name = fileFor(cell, preferred);
  const result = name && faces.get(name)?.glyph(cell);
  return result || faces.get("Anybody")?.glyph("O") || openO;
}

export const letters: Letters = { glyph: (text) => glyph(text, region) };

export function lettersFor(language?: string): Letters {
  const preferred = regionFor(language, "");
  return { glyph: (text) => glyph(text, preferred) };
}

export function hasLetters(text: string, options?: Options): boolean {
  const preferred = options?.language ? regionFor(options.language, text) : region;
  return pieces(text).every((cell) => {
    if (/^\s+$/.test(cell)) return true;
    const name = fileFor(compose(cell), preferred);
    return !!name && faces.has(name);
  });
}
