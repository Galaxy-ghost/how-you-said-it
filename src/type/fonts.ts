// Painter contract: await loadLetters(text, { language, signal }), then use letters.
// For concurrent takes use lettersFor(language). Metrics live on letters.glyph(text).
// stemRange(face, aspect, text) takes the cell text in both stroke and loneStroke.
// writeLetter and traceLetter are unchanged. Use pieces(text) in score after spelling,
// so joined scripts keep whole runs, and reverse rows only for Arabic and Hebrew.
import { Face, type Letters } from "./glyphs.ts";

export type { Letters } from "./glyphs.ts";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const joined =
  /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}]/u;

export function pieces(text: string) {
  const cells: string[] = [];
  let joining = false;
  for (const { segment } of graphemes.segment(text)) {
    const join = joined.test(segment);
    if (joining && join) cells[cells.length - 1] += segment;
    else cells.push(segment);
    joining = join;
  }
  return cells;
}

type Options = { signal?: AbortSignal; language?: string };
const root = new URL(`${import.meta.env.BASE_URL}fonts/`, document.baseURI).href;
let anybody: Face;

export async function loadLetters(_text: string, options?: Options): Promise<void> {
  if (anybody) return;
  const url = `${root}harfbuzz/index.mjs`;
  const [hb, response] = await Promise.all([
    import(/* @vite-ignore */ url) as Promise<
      typeof import("../../public/fonts/harfbuzz/index.mjs")
    >,
    fetch(`${root}Anybody.ttf`, { signal: options?.signal }),
  ]);
  if (!response.ok) throw new Error(`Anybody.ttf ${response.status}`);
  anybody = new Face(hb, await response.arrayBuffer(), {
    weights: [100, 900],
    widths: [50, 100, 150],
    full: "H",
    stem: "I",
  });
}

export const letters: Letters = {
  glyph(text) {
    const glyph = anybody.glyph(text.normalize()) ?? anybody.glyph("O");
    if (!glyph) throw new Error("Missing O");
    return glyph;
  },
};
export function lettersFor(_language?: string): Letters {
  return letters;
}
export function hasLetters(text: string, _options?: Options): boolean {
  return !!anybody && [...text.normalize()].every((c) => /\s/.test(c) || anybody.has(c));
}
