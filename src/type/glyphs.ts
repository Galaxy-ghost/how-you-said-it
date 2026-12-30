// Outlines come from the font at run time through HarfBuzz, so any script the font covers works.
// A glyph is sampled once at the corners of the design space. Every later shape is a weighted sum of those corners.
import type * as HarfBuzz from "../../public/fonts/harfbuzz/index.mjs";

type HB = typeof HarfBuzz;
type Plan = { weights: number[]; widths: number[]; full: string; stem: string };
type Cell = { x: number; y: number; w: number; h: number };
export type Glyph = NonNullable<ReturnType<Face["sample"]>>;
export type Letters = { glyph(text: string): Glyph };

const CURVE_STEPS = 12;
const FURTHEST = 4.2;

export class Face {
  private font: HarfBuzz.Font;
  private cache = new Map<string, Glyph>();
  private cap = 0;
  private base = 0;
  private stem: number[] = [];

  constructor(
    private hb: HB,
    data: ArrayBuffer,
    private plan: Plan,
  ) {
    this.font = new hb.Font(new hb.Face(new hb.Blob(data)));
    const full = this.sample(plan.full),
      stem = this.sample(plan.stem);
    if (!full || !stem) throw new Error("Missing reference glyph");
    this.cap = full.height;
    this.base = full.bottom;
    this.stem = plan.stem === "一" ? stem.heights : stem.widths;
  }

  has(c: string) {
    return !!this.font.nominalGlyph(c.codePointAt(0) ?? 0);
  }

  glyph(text: string) {
    const cached = this.cache.get(text);
    if (cached) return cached;
    const g = this.sample(text);
    if (g) this.cache.set(text, g);
    return g;
  }

  sample(text: string) {
    const hb = this.hb;
    const corners = [];
    for (const wght of this.plan.weights)
      for (const wdth of this.plan.widths) {
        this.font.setVariations([new hb.Variation("wght", wght), new hb.Variation("wdth", wdth)]);
        const buffer = new hb.Buffer();
        buffer.addText(text);
        buffer.guessSegmentProperties();
        hb.shape(this.font, buffer);
        const infos = buffer.getGlyphInfos();
        const positions = buffer.getGlyphPositions();
        const contours: number[][] = [];
        let penX = 0;
        if (infos.some((info) => !info.codepoint)) return;
        infos.forEach((info, i) => {
          flatten(
            this.font.glyphToJson(info.codepoint),
            penX + positions[i].xOffset,
            positions[i].yOffset,
            contours,
          );
          penX += positions[i].xAdvance;
        });
        if (!contours.length) return;
        corners.push(contours);
      }
    const lengths = corners[0].map((c) => c.length / 2);
    const points = corners.map((contours) => Float32Array.from(contours.flat()));
    const boxes = points.map(bounds);
    points.forEach((p, k) => {
      for (let i = 0; i < p.length; i += 2) p[i] -= boxes[k].x0;
    });
    const heights = boxes.map((b) => b.y1 - b.y0);
    // Letters fill their cell exactly. Small marks such as an apostrophe keep their place on the line.
    // So does a flat one such as the Japanese long-vowel bar, which then only grows longer, as it does in handwriting.
    const fills = !(heights[1] < 0.4 * this.cap) && !/^['’-]$/.test(text);
    const widths = boxes.map((b) => b.x1 - b.x0);
    // A lone stroke such as I or ! has no counter, so the width axis hardly moves it.
    const lone =
      /^[!！'’¡|।]$/.test(text) ||
      (this.plan.widths[0] !== this.plan.widths[2] && widths[2] - widths[0] < 0.14 * widths[1]);
    return {
      stem: this.stem,
      cap: this.cap,
      base: this.base,
      lengths,
      points,
      widths,
      heights,
      height: heights[1],
      bottom: boxes[1].y0,
      fills,
      lone,
      across: strokes(contoursOf(points[1], lengths), 0),
      down: strokes(contoursOf(points[1], lengths), 1),
    };
  }
}

function flatten(commands: HarfBuzz.SvgPathCommand[], dx: number, dy: number, out: number[][]) {
  let c: number[] = [],
    x = 0,
    y = 0;
  for (const { type, values: v } of commands) {
    if (type === "M") {
      c = [v[0] + dx, v[1] + dy];
      out.push(c);
      [x, y] = v;
    } else if (type === "L") {
      c.push(v[0] + dx, v[1] + dy);
      [x, y] = v;
    } else if (type === "Q" || type === "C") {
      const [ax, ay, bx, by, ex, ey] =
        type === "C"
          ? v
          : [
              x + ((v[0] - x) * 2) / 3,
              y + ((v[1] - y) * 2) / 3,
              v[2] + ((v[0] - v[2]) * 2) / 3,
              v[3] + ((v[1] - v[3]) * 2) / 3,
              v[2],
              v[3],
            ];
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS,
          m = 1 - t;
        c.push(
          m * m * m * x + 3 * m * m * t * ax + 3 * m * t * t * bx + t * t * t * ex + dx,
          m * m * m * y + 3 * m * m * t * ay + 3 * m * t * t * by + t * t * t * ey + dy,
        );
      }
      [x, y] = [ex, ey];
    }
  }
}

function contoursOf(p: Float32Array, lengths: number[]) {
  let at = 0;
  return lengths.map((n) => {
    const start = at;
    at += n;
    return p.subarray(start * 2, at * 2);
  });
}

// How many strokes a straight cut through the letter meets: across for M is 4, down for E is 3.
// This is what limits how black it may get, and it is as true for 雪 as for M.
function strokes(contours: Float32Array[], along: number) {
  const other = 1 - along;
  let lo = 1e9,
    hi = -1e9,
    most = 1;
  for (const c of contours)
    for (let i = other; i < c.length; i += 2) {
      lo = Math.min(lo, c[i]);
      hi = Math.max(hi, c[i]);
    }
  for (let k = 1; k < 12; k++) {
    const cut = lo + ((hi - lo) * (k + 0.37)) / 12.7;
    let hits = 0;
    for (const c of contours)
      for (let i = 0; i < c.length; i += 2) {
        const j = (i + 2) % c.length;
        if (c[i + other] <= cut !== c[j + other] <= cut) hits++;
      }
    most = Math.max(most, hits / 2);
  }
  return Math.min(8, Math.round(most));
}

function bounds(p: Float32Array) {
  let x0 = 1e9,
    x1 = -1e9,
    y0 = 1e9,
    y1 = -1e9;
  for (let i = 0; i < p.length; i += 2) {
    x0 = Math.min(x0, p[i]);
    x1 = Math.max(x1, p[i]);
    y0 = Math.min(y0, p[i + 1]);
    y1 = Math.max(y1, p[i + 1]);
  }
  return { x0, x1, y0, y1 };
}

const corner = new Float32Array(6);

// `d` is the width axis with 0 = 50, 1 = 100, 2 = 150. Outside 0..2 it carries on along the same line:
// the counter keeps growing and the stem does not, which is how one vowel can cross the frame.
function cornerWeights(u: number, d: number) {
  const lo = d < 1 ? 0 : 1,
    f = d - lo;
  corner.fill(0);
  corner[lo] = (1 - u) * (1 - f);
  corner[lo + 1] = (1 - u) * f;
  corner[3 + lo] = u * (1 - f);
  corner[4 + lo] = u * f;
}

const at = (six: number[], u: number, k: number) => six[k] * (1 - u) + six[3 + k] * u;

export function stemRange(letters: Letters, aspect: number, text: string) {
  const face = letters.glyph(text);
  const k = aspect < 0.45 ? 0 : aspect < 0.7 ? 1 : 2;
  return [face.stem[k] / face.cap, face.stem[3 + k] / face.cap];
}

let scratch = new Float32Array(8192);

// Leaves the outline of one letter, fitted exactly to its cell, in `scratch` and returns the glyph.
function fitLetter(face: Letters, text: string, cell: Cell, weight: number) {
  const g = face.glyph(text);
  const target = (cell.w / cell.h) * (g.fills ? g.height : g.cap);
  const w0 = at(g.widths, weight, 0),
    w1 = at(g.widths, weight, 1),
    w2 = at(g.widths, weight, 2);
  let d =
    target < w1 ? (target - w0) / Math.max(1, w1 - w0) : 1 + (target - w1) / Math.max(1, w2 - w1);
  if (g.lone || w2 - w0 < 1) d = 1;
  d = Math.min(FURTHEST, Math.max(-0.45, d));
  cornerWeights(weight, d);

  const n = g.points[0].length;
  if (scratch.length < n) scratch = new Float32Array(n * 2);
  const [a, b, c, e, f, i6] = g.points;
  const [ka, kb, kc, ke, kf, ki] = corner;
  let x0 = 1e9,
    x1 = -1e9,
    y0 = 1e9,
    y1 = -1e9;
  for (let i = 0; i < n; i += 2) {
    const x = a[i] * ka + b[i] * kb + c[i] * kc + e[i] * ke + f[i] * kf + i6[i] * ki;
    const y =
      a[i + 1] * ka +
      b[i + 1] * kb +
      c[i + 1] * kc +
      e[i + 1] * ke +
      f[i + 1] * kf +
      i6[i + 1] * ki;
    scratch[i] = x;
    scratch[i + 1] = y;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (!g.fills) {
    y0 = g.base;
    y1 = g.base + g.cap;
  }
  const sx = cell.w / (x1 - x0),
    sy = cell.h / (y1 - y0),
    bottom = cell.y + cell.h;
  for (let i = 0; i < n; i += 2) {
    scratch[i] = cell.x + (scratch[i] - x0) * sx;
    scratch[i + 1] = bottom - (scratch[i + 1] - y0) * sy;
  }
  return g;
}

/** Writes one letter as triangles for the stencil into `out` at `o`. Returns the new offset. */
export function writeLetter(
  face: Letters,
  text: string,
  cell: Cell,
  weight: number,
  out: Float32Array,
  o: number,
) {
  const g = fitLetter(face, text, cell, weight);
  let p = 0;
  for (const len of g.lengths) {
    const px = scratch[p * 2],
      py = scratch[p * 2 + 1];
    for (let i = 1; i < len - 1; i++) {
      const q = (p + i) * 2;
      out[o++] = px;
      out[o++] = py;
      out[o++] = scratch[q];
      out[o++] = scratch[q + 1];
      out[o++] = scratch[q + 2];
      out[o++] = scratch[q + 3];
    }
    p += len;
  }
  return o;
}

/** Adds one letter to a 2D path. The controls are set with the same letters as the film. */
export function traceLetter(face: Letters, text: string, cell: Cell, weight: number, path: Path2D) {
  const g = fitLetter(face, text, cell, weight);
  let p = 0;
  for (const len of g.lengths) {
    path.moveTo(scratch[p * 2], scratch[p * 2 + 1]);
    for (let i = 1; i < len; i++) path.lineTo(scratch[(p + i) * 2], scratch[(p + i) * 2 + 1]);
    path.closePath();
    p += len;
  }
}
