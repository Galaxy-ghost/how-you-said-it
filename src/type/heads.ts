import type { People } from "../score.ts";
export type Box = { x: number; y: number; w: number; h: number };
const COVERED = 128;
const HEAD_TALL = 1.5; // crown to chin, against the width at the ears

/** Heads in one frame of the grid: crown, chin and sides, 0 to 1 of the film. */
export function findHeads(grid: Uint8Array, offset: number, cols: number, rows: number) {
  const on = (r: number, c: number) => grid[offset + r * cols + c] >= COVERED;
  const crown = Array.from({ length: cols }, (_, c) => {
    let r = 0;
    while (r < rows && !on(r, c)) r++;
    return r;
  });
  const heads = [];
  for (let c = 0; c < cols; c++) {
    if (crown[c] >= rows - 2 || (c && crown[c] >= crown[c - 1])) continue;
    let end = c;
    while (end + 1 < cols && crown[end + 1] === crown[c]) end++;
    if (end + 1 < cols && crown[end + 1] < crown[c]) continue; // still climbing
    const middle = (c + end) >> 1;
    if (!standsOut(crown, c, end)) continue;
    heads.push(measure(on, middle, crown[c], cols, rows));
  }
  return heads.filter((h) => h.right - h.left > 1.6 / cols);
}

// A peak is a head when the outline falls away from it on both sides, or runs into the edge of the frame.
function standsOut(crown: number[], from: number, to: number) {
  const fall = 3,
    side = (step: number, start: number) => {
      for (let i = start; i >= 0 && i < crown.length; i += step) {
        if (crown[i] < crown[from]) return false;
        if (crown[i] >= crown[from] + fall) return true;
      }
      return true;
    };
  return side(-1, from) && side(1, to);
}

function measure(
  on: (r: number, c: number) => boolean,
  middle: number,
  top: number,
  cols: number,
  rows: number,
) {
  let wide = 0,
    left = middle,
    right = middle,
    chin = rows,
    before = 0,
    across = 0;
  let shutLeft = -1,
    shutRight = cols; // a side is shut where the head touches the next person
  for (let r = top; r < rows; r++) {
    let l = middle,
      e = middle;
    if (!on(r, middle)) {
      chin = r;
      break;
    }
    while (l > shutLeft + 1 && on(r, l - 1)) l--;
    while (e < shutRight - 1 && on(r, e + 1)) e++;
    const deep = r - top,
      grown = deep >= wide * 0.75 && wide > 1;
    if (grown && e - l + 1 < wide * 0.78) {
      chin = r + 2;
      break;
    } // the neck
    if (grown && e - l + 1 > before * 1.3) {
      chin = r + 1;
      break;
    } // the shoulders
    if (!across && deep > 1 && deep >= wide * 0.6) across = wide; // about the ears
    if (across && deep >= across * HEAD_TALL) {
      chin = r;
      break;
    }
    if (deep > 2) {
      if (left - l > 2) {
        shutLeft = left - 1;
        l = left;
      }
      if (e - right > 2) {
        shutRight = right + 1;
        e = right;
      }
    }
    before = e - l + 1;
    if (before > wide) {
      wide = before;
      left = l;
      right = e;
    }
  }
  return {
    left: left / cols,
    right: (right + 1) / cols,
    crown: top / rows,
    chin: Math.min(1, chin / rows),
  };
}

// Compute only the span needed by a shot. Thirty minutes of film need no up-front scan.
export class Heads {
  private centers = new Map<number, number>();
  private silhouettes = new Map<number, ReturnType<typeof findHeads>>();
  private tracks = new Map<number, { chin: number; brow: number; crown: number }>();
  constructor(
    readonly people: People,
    readonly crop: (t: number) => Box,
  ) {}
  frame(t: number) {
    const i = this.people.frameAt(t);
    return i === this.people.frames - 1 && t > this.people.timeAt(i) + 1.5 / this.people.fps
      ? -1
      : i;
  }
  shotEnd(t: number) {
    const frame = this.people.frameAt(t);
    const next = this.people.cuts.find((c) => c > frame);
    return next === undefined ? Infinity : this.people.timeAt(next);
  }
  private bounds(f: number) {
    const { cuts, frames } = this.people;
    const i = cuts.findLastIndex((c) => c <= f);
    return [cuts[i] ?? 0, cuts[i + 1] ?? frames];
  }
  center(t: number) {
    const { cols, rows, cover } = this.people;
    const f = this.frame(t),
      [from, to] = this.bounds(f);
    let sum = 0,
      n = 0;
    for (let j = Math.max(from, f - 30); j < Math.min(to, f + 31); j++) {
      let v = this.centers.get(j);
      if (v === undefined) {
        let total = 0,
          at = 0;
        for (let r = 0; r < rows * 0.7; r++)
          for (let c = 0; c < cols; c++) {
            const a = cover[(j * rows + r) * cols + c];
            total += a;
            at += (a * (c + 0.5)) / cols;
          }
        v = total > 255 * cols * rows * 0.005 ? at / total : 0.5;
        this.centers.set(j, v);
      }
      const weight = 31 - Math.abs(j - f);
      sum += weight * v;
      n += weight;
    }
    return n ? sum / n : 0.5;
  }
  private measure(f: number) {
    const cached = this.tracks.get(f);
    if (cached) return cached;
    const { cols, rows, cover } = this.people;
    const crop = this.crop(this.people.timeAt(f));
    const heads = this.silhouettes.get(f) ?? findHeads(cover, f * cols * rows, cols, rows);
    this.silhouettes.set(f, heads);
    let chin = 0,
      brow = 1,
      crown = 1;
    for (const h of heads) {
      const x0 = (h.left - crop.x) / crop.w,
        x1 = (h.right - crop.x) / crop.w,
        tall = (h.chin - h.crown) / crop.h;
      if (Math.min(x1, 1) - Math.max(x0, 0) < 0.35 * (x1 - x0) || tall < 0.05) continue;
      chin = Math.max(chin, (h.chin - crop.y) / crop.h + 0.02 + 0.1 * tall);
      brow = Math.min(brow, (h.crown - crop.y) / crop.h + 0.3 * tall);
      crown = Math.min(crown, (h.crown - crop.y) / crop.h);
    }
    const result = { chin, brow, crown };
    // A live detection may still change the crop inside the last 30 frames.
    if (f + 30 < this.people.frames) this.tracks.set(f, result);
    return result;
  }
  at(t: number) {
    const f = this.frame(t),
      [from, to] = this.bounds(f);
    const within = (j: number) => Math.max(from, Math.min(to - 1, j));
    const local = Array.from({ length: 37 }, (_, i) => this.measure(within(f + i - 18)));
    // The highest a line may never reach, or the lowest, over the last quarter second. Averaged, so nothing jumps.
    const steady = (side: "chin" | "brow" | "crown") => {
      const extreme = side === "chin" ? Math.max : Math.min;
      let sum = 0;
      for (let j = 0; j < 25; j++)
        sum += extreme(...local.slice(j, j + 13).map((heads) => heads[side]));
      return extreme(sum / 25, local[16][side], local[18][side], local[20][side]);
    };
    return { chin: Math.min(1, steady("chin")), brow: steady("brow"), crown: steady("crown") };
  }
}
