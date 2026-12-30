// <land-word>: words that fill whatever land they are given, set with the same letters as the film.

import { letters as face, hasLetters, loadLetters } from "../type/fonts.ts";
import { traceLetter } from "../type/glyphs.ts";
import type { Cell } from "../type/land.ts";
import { setRow } from "../type/land.ts";
import { bare } from "../type/lines.ts";

type Spec = {
  text: string;
  weight: number;
  progress?: number;
  voice?: (i: number, n: number) => number;
  rows?: number;
};
type Piece = ReturnType<typeof bare>;
declare global {
  interface HTMLElementTagNameMap {
    "land-word": LandWord;
  }
}
const MAY_BREAK = /\u00ad/g;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ruler = document.createElement("canvas").getContext("2d");
const inBrowserFont = /[^\p{Script=Latin}\p{Script=Common}]/u;

class LandWord extends HTMLElement {
  #canvas = document.createElement("canvas");
  #text = document.createElement("span");
  #spec: Spec = { text: "", weight: 0.6 };
  #heat = 0;
  #goal = 0;
  #running = false;
  #asked = "";
  #color = "";

  connectedCallback() {
    if (this.#canvas.parentNode) return;
    this.#canvas.setAttribute("aria-hidden", "true");
    this.append(this.#text, this.#canvas);
    new ResizeObserver(() => this.draw()).observe(this);
  }

  /**
   * text, and weight 0..1. `progress` 0..1 opens the letters from left to right. `voice` is a function (i, n) -> loudness 0..1
   * for letters that move with a voice. `rows` forces a number of rows.
   */
  set(spec: Spec) {
    const before = this.#spec;
    this.#spec = { ...before, ...spec };
    const same = (Object.keys(spec) as (keyof Spec)[]).every((k) => before[k] === spec[k]);
    if (same && this.#color === getComputedStyle(this).color) return;
    this.#text.textContent = this.#spec.text.replace(MAY_BREAK, "");
    this.draw();
  }

  /** 1 while pointed at or focused: the letters grow heavier with their land. */
  warm(goal: number) {
    this.#goal = goal;
    if (calm.matches) {
      this.#heat = goal;
      return this.draw();
    }
    if (!this.#running) {
      this.#running = true;
      requestAnimationFrame(() => this.#step());
    }
  }

  #step() {
    this.#heat += (this.#goal - this.#heat) * 0.28;
    if (Math.abs(this.#goal - this.#heat) < 0.01) {
      this.#heat = this.#goal;
      this.#running = false;
    }
    this.draw();
    if (this.#running) requestAnimationFrame(() => this.#step());
  }

  // The browser sets scripts this font does not have. It also sets a word until the letters for it have arrived.
  #plain() {
    const text = (this.#text.textContent ?? "").toUpperCase();
    if (inBrowserFont.test(text)) return true;
    if (hasLetters(text)) return false;
    if (this.#asked !== text) {
      this.#asked = text;
      loadLetters(text).then(
        () => this.draw(),
        () => {},
      );
    }
    return true;
  }

  // Plain words are pulled to fill their land as far as they stay themselves.
  #stretch(W: number, H: number, weight: number) {
    if (!ruler) return;
    const { style, textContent } = this.#text,
      size = H * 0.7;
    ruler.font = `${weight > 0.6 ? 800 : 400} ${size}px Anybody, system-ui`;
    const wide = Math.max(1, ruler.measureText((textContent ?? "").toUpperCase()).width),
      across = Math.min(1.6, W / wide),
      down = Math.min(1, across * 1.8);
    style.cssText = `font: ${ruler.font}; line-height: ${H}px; right: auto; transform-origin: 0 50%; transform: scale(${across}, ${down})`;
  }

  draw() {
    const { text, weight, progress, voice, rows } = this.#spec;
    const plain = this.#plain();
    this.toggleAttribute("plain", plain);

    const W = this.clientWidth,
      H = this.clientHeight,
      dpr = devicePixelRatio;
    if (plain) this.#stretch(W, H, weight);
    if (plain || W < 6 || H < 6) {
      this.#canvas.width = 0;
      return;
    }
    const canvas = this.#canvas,
      w = Math.round(W * dpr),
      h = Math.round(H * dpr);
    canvas.width = w;
    canvas.height = h;
    // A word may go on in the next row where a soft hyphen allows it, on tall land or when more rows are asked for.
    const words = text
        .replace(MAY_BREAK, h > 1.1 * w || (rows ?? 1) > 1 ? " " : "")
        .split(" ")
        .filter(Boolean)
        .map(bare),
      count = words.reduce((a, l) => a + l.length, 0);
    const lines = breakWords(words, w, h, rows),
      gutter = Math.max(1.6 * dpr, Math.min(w, h / lines.length) * 0.045);
    const path = new Path2D(),
      cells: Cell[] = [];
    let i = 0,
      y = -gutter / 2;
    const tall = (h + gutter) / lines.length;
    for (const line of lines) {
      const items = line.map((letters) => ({
        index: 0,
        ink: [],
        letters: letters.map(({ text, base }) => {
          const open = progress == null ? 1 : clamp(progress * count - i),
            loud = voice ? voice(i, count) : 0;
          i++;
          const how = progress != null ? 0.62 + 0.6 * open : voice ? 0.75 + 1.1 * loud : 1;
          const heavy =
            progress != null
              ? 0.08 + 0.87 * open
              : voice
                ? 0.25 + 0.75 * loud
                : weight + 0.3 * this.#heat;
          return { text, there: 1, width: base * how, weight: clamp(heavy) };
        }),
      }));
      setRow(
        { items },
        { x: -gutter / 2, y: y + gutter / 2, w: w + gutter, h: tall - gutter, gutter },
        face,
        cells,
      );
      y += tall;
    }
    for (const c of cells) traceLetter(face, c.text, c, c.weight, path);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    this.#color = getComputedStyle(this).color;
    ctx.fillStyle = this.#color;
    ctx.fill(path);
  }
}
customElements.define("land-word", LandWord);

// As many rows as make the letters most like letters: about six tenths as wide as they are tall.
function breakWords(words: Piece[], w: number, h: number, wanted: number | undefined) {
  const n = words.length;
  if (n > 10 || !n) return [words];
  let best = null;
  for (let cut = 0; cut < 1 << (n - 1); cut++) {
    const rows = [[words[0]]];
    for (let i = 1; i < n; i++)
      cut & (1 << (i - 1)) ? rows.push([words[i]]) : rows[rows.length - 1].push(words[i]);
    if (wanted && rows.length !== Math.min(wanted, n)) continue;
    let cost = rows.length * 0.05;
    for (const row of rows) {
      const wide =
        row.reduce((a, l) => a + l.reduce((b, c) => b + c.base, 0), 0) + (row.length - 1) * 0.35;
      const small = rows.length > 1 && wide < 1.9 ? 0.8 : 0; // no "is" or "it" as wide as the slab
      cost += (Math.log(w / wide / (h / rows.length) / 0.62) ** 2 + small) / rows.length;
    }
    if (!best || cost < best.cost) best = { cost, rows };
  }
  return best?.rows ?? [words];
}
