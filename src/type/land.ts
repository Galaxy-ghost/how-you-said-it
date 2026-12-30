import type { Word } from "../score.ts";
import type { Letters } from "./fonts.ts";
import type { Box, Heads } from "./heads.ts";
import type { Ink, Line, Part, Plan } from "./lines.ts";
export type Cell = Box & { index: number; text: string; ink: Ink; weight: number };
export type View = {
  cells: Cell[];
  rows: { y0: number; y1: number; behind: boolean; flood: number }[];
};
type Letter = {
  text: string;
  there: number;
  width: number;
  weight: number;
  caret?: boolean;
  air?: number;
  fixed?: number;
};
type Item = { index: number; ink: Ink; letters: Letter[]; unsaid?: boolean };
export type Row = {
  height: number;
  items: Item[];
  sky?: boolean;
  fill?: boolean;
  clear?: Plan["clear"];
  lift?: number;
  behind?: boolean;
};
type RowBox = Box & { gutter: number; seen?: Float32Array | null; behind?: boolean };
type Frame = {
  W: number;
  H: number;
  land: typeof NO_EDGES;
  chin: number;
  brow: number;
  crown: number;
  cover: ReturnType<typeof coverAt> | null;
  limit: number;
  left?: number;
};
type FrameAt = (t: number) => Frame;
export type Place = Part & { off: boolean; ink: Ink; alike: boolean };
export type Syllable = { start: number; end: number; peak: number; open: boolean; ink: Ink };

import { stemRange } from "./glyphs.ts";
// Divides the land. Pure: the same time, words, people and size always give the same picture.
import { claim, leftward, strength } from "./lines.ts";

const LEAD = 0.05;
const LEAVE = 0.16;
const ARRIVE = 0.62; // a word is this much of its size in its first frame, so it is read at once
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const spring = (t: number, w = 30, z = 0.62) => {
  if (t <= 0) return 0;
  const d = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t));
};
const settle = (t: number, k: number) => (t <= 0 ? 0 : 1 - Math.exp(-t / k));
const arrive = (t: number) => (t <= 0 ? 0 : ARRIVE + (1 - ARRIVE) * spring(t));

/** Heaviness 0..1 from how hard the word was said and how loud this letter was inside it. */
const heavy = (force: number, loud: number) => clamp(0.02 + force ** 0.85 * (0.42 + 0.68 * loud));

/* ---- the land ---- */

// Tall videos are watched inside an app that puts its own buttons on the edges. Fractions of 1080 by 1920.
const APP_EDGES = { x0: 48 / 1080, x1: 1 - 150 / 1080, y0: 210 / 1920, y1: 1 - 385 / 1920 };
const NO_EDGES = { x0: 0, x1: 1, y0: 0, y1: 1 };
export const landOf = (aspect: number, forPhones = aspect < 0.7) =>
  forPhones ? APP_EDGES : NO_EDGES;
export const landAspect = (aspect: number, limit: number, forPhones?: boolean) => {
  const { x0, x1, y0, y1 } = landOf(aspect, forPhones);
  return (aspect * (x1 - x0)) / ((y1 - y0) * Math.max(limit, 0.3));
};

/* ---- the film scene at time t ---- */

/** `limit` 0..1 is how much of the land the voice may take. `calm` is reduced motion. */
export function spoken(
  lines: Line[],
  t: number,
  { limit, calm }: { limit: number; calm: boolean },
) {
  return calm ? still(lines, t, limit) : lines.flatMap((line, n) => speaking(line, n, t, limit));
}

function speaking(line: Line, n: number, t: number, limit: number) {
  const { exit, cutShort } = line;
  if (t < line.start - LEAD || t > exit + (cutShort ? 0 : LEAVE)) return [];
  const leave = 1 - clamp((t - exit) / LEAVE) ** 2;
  const yielded = 1 - 0.5 * settle(t - line.nextStart, 0.12);
  const lift = hand(line);
  return line.rows.map((words, r) => {
    let height = 0;
    const items = words
      .map((w) => {
        const here = arrive(t - w.word.start + LEAD),
          rest = w === line.words.at(-1) ? 0.85 : 0.52;
        const breath = rest + (1 - rest) * (t < w.quiet ? 1 : Math.exp(-(t - w.quiet) / 0.2));
        const force = strength(w.word);
        height = Math.max(height, ask(claim(force) * breath, limit) * here * pulled(w.word));
        return {
          index: w.index,
          ink: w.ink,
          letters: w.letters.map((l) => {
            const age = t - l.start + LEAD,
              held = clamp(age / Math.max(l.hold, 0.02)),
              said = settle(age, 0.03);
            const now =
              age > 0 && age < l.hold
                ? 1.25
                : age <= 0
                  ? 1
                  : 1 + 0.25 * Math.exp(-(age - l.hold) / 0.09);
            return {
              text: l.text,
              there: Math.min(1, here),
              width: l.pull * here * (0.55 + 0.45 * held) * now,
              weight: heavy(force, l.loud) * (0.4 + 0.6 * said),
            };
          }),
        };
      })
      .filter((it) => it.letters.length && it.letters[0].there > 0);
    if (line.leftward) for (const it of items.reverse()) it.letters.reverse();
    return row(line, n, r, height * leave * yielded, items, t, lift);
  });
}

// Without motion the land of a line is divided once. Words appear in their own place and nothing slides.
function still(lines: Line[], t: number, limit: number) {
  const n = lines.findLastIndex((l) => t >= l.start - LEAD),
    line = lines[n];
  if (!line || t > line.end + 1.15) return [];
  return line.rows.map((words, r) => {
    const items = words.map((w) => {
      const force = strength(w.word);
      return {
        index: w.index,
        ink: w.ink,
        unsaid: t < w.word.start - LEAD,
        letters: w.letters.map((l) => ({
          text: l.text,
          there: 1,
          width: l.pull,
          weight: heavy(force, l.loud),
        })),
      };
    });
    if (line.leftward) for (const it of items.reverse()) it.letters.reverse();
    return row(
      line,
      n,
      r,
      Math.max(...words.map((w) => ask(claim(strength(w.word)) * 0.85, limit) * pulled(w.word))),
      items,
      t,
      hand(line),
    );
  });
}

const ask = (share: number, limit: number) => Math.max(share * limit, 0.075);

// A hand can take a word past what the voice did, and a line hung clear of the heads follows it down behind them.
const pulled = (word: Word) => 1 + 0.9 * Math.max(0, word.push);
const hand = (line: Line) => 1 + Math.max(0, ...line.words.map((w) => w.word.push));

function row(
  line: Line,
  n: number,
  r: number,
  height: number,
  items: Item[],
  t: number,
  lift: number,
) {
  const plan = line.plans?.find((p) => t < p.until) ?? NO_PLAN;
  const behind = r < line.rows.length - plan.front;
  return {
    id: n * 16 + r,
    height,
    items,
    behind,
    lift,
    sky: plan.sky && behind,
    clear: behind ? plan.clear : undefined,
  };
}

const NO_PLAN: Plan = { sky: false, front: Infinity, until: Infinity };

/* ---- where the person stands ---- */

/**
 * One choice for each line in each shot. `front` is how many of its lowest rows lie in front of the body. The rows behind
 * it stand on the ground, or hang from the sky, or hang clear above the brows or the hair where a head would hide too much.
 * Rows in front never rise past the chin, so no choice can cut a face.
 * The line is also broken into rows here, because the land under a chin is wider than the land of the whole frame.
 */
export function planLines(
  lines: Line[],
  people: Heads | null,
  frameAt: FrameAt,
  options: { limit: number },
) {
  for (const line of lines) {
    if (!people) {
      line.rows = line.breaks[0];
      line.plans = [];
      continue;
    }
    const tries = line.breaks.map((rows) => planShots({ ...line, rows }, people, frameAt, options));
    const best = tries.reduce((a, b) => (b.worth > a.worth + 0.02 ? b : a));
    line.rows = best.rows;
    line.plans = best.plans;
  }
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    if (!next) return;
    // Rows in front of the body cannot be pushed up past the face, and nothing old may stand below something new.
    const mine = line.plans.at(-1),
      its = next.plans[0];
    const grounded = mine && (mine.front || !mine.sky),
      above = its && its.front < next.rows.length;
    const inTheWay = grounded && above && (its.sky || mine.front);
    const gone = next.start - LEAD;
    if (inTheWay) line.exit = Math.min(line.exit, gone);
    line.cutShort =
      line.exit <= gone + 0.001 &&
      (inTheWay ? line.exit + LEAVE > gone : line.exit < line.end + 1.1);
  });
}

function planShots(line: Line, people: Heads, frameAt: FrameAt, options: { limit: number }) {
  // Where the voice may not take all of the picture, everything it says stands on the ground, below the edge.
  const mayHang = options.limit > 0.95;
  const plans: Plan[] = [],
    n = line.rows.length;
  let sum = 0,
    long = 0;
  for (let t = line.start; t < line.exit; ) {
    const until = Math.min(line.exit, people.shotEnd(t));
    const choices = Array.from({ length: n + 1 }, (_, front) => [
      { front, sky: false },
      ...(mayHang && front < n
        ? [
            { front, sky: true },
            { front, sky: true, clear: "brow" as const },
            { front, sky: true, clear: "crown" as const },
          ]
        : []),
    ]).flat();
    let best: (Plan & { worth: number }) | null = null;
    for (const c of choices) {
      const worth = read(line, { ...c, until: Infinity }, t, until, frameAt, options);
      if (!best || worth > best.worth) best = { ...c, worth, until };
    }
    if (!best) break;
    plans.push(best);
    sum += best.worth * (until - t);
    long += until - t;
    t = until + 0.001;
  }
  if (plans.length) plans[plans.length - 1].until = Infinity;
  return { rows: line.rows, plans, worth: long ? sum / long : 0 };
}

// Letters somebody stands in front of are the point of all this. They are given up only for words that would be lost.
const COST_OF_CLEAR = { brow: 0.03, crown: 0.1 };

// How well a line reads with this plan, from 0 to 1, over the time it is on screen.
function read(
  line: Line,
  plan: Plan,
  from: number,
  to: number,
  frameAt: FrameAt,
  { limit }: { limit: number },
) {
  let sum = 0,
    n = 0;
  for (let t = from + 0.04; t < to; t += 0.14) {
    const rows = speaking(
      { ...line, plans: [plan], nextStart: Infinity, exit: Infinity },
      0,
      t,
      limit,
    );
    const frame = frameAt(t),
      { live, heights, seen, wanted, fair, room } = share(rows, frame);
    const wide = (frame.land.x1 - frame.land.x0) * frame.W;
    let good = 0,
      all = 0,
      worst = 1;
    live.forEach((r, k) => {
      const { open, spoiled } = r.behind && seen[k] ? through(seen[k]) : { open: 1, spoiled: 0 };
      const size = clamp(heights[k] / fair[k]) ** 0.5;
      const letters = r.items.reduce(
        (a, it) => a + it.letters.reduce((b, l) => b + Math.min(1.5, l.width), 0),
        0.01,
      );
      const shape = Math.log((wide * open) / letters / (heights[k] * room) / 0.6); // 0.6 is a letter at ease
      const depth = open < 0.94 && open > 0.55 ? 0.1 : 0; // a word behind somebody is worth a little
      const legible =
        size *
        smooth(0.15, 0.65, open) *
        (1 - spoiled) ** 1.5 *
        Math.exp((-shape * shape) / (shape < 0 ? 2.4 : 4)); // narrow letters are harder to read than wide ones
      good += wanted[k] * (legible + depth);
      all += wanted[k];
      worst = Math.min(worst, legible);
    });
    // One lost word spoils a line, however loud the others are.
    if (all) {
      sum += good / all - 0.6 * (1 - worst) ** 2;
      n++;
    }
  }
  return n ? sum / n - (plan.clear ? COST_OF_CLEAR[plan.clear] : 0) : 0;
}

// What is left of a row behind somebody: how much of its width shows, and what share of its letters is cut.
// Letters make way for a body that fills the row. The top of a head cuts through them.
function through(seen: Float32Array) {
  let open = 0,
    cut = 0;
  for (const covered of seen) {
    const here = 1 - 0.97 * covered;
    open += here;
    cut += here * smooth(0.15, 0.6, covered);
  }
  return { open: open / seen.length, spoiled: cut / open };
}

/** How covered each column of the picture is between two heights, or null where nobody is known. */
export function coverAt(people: Heads, t: number, crop: Box) {
  const { cols, rows, cover: grid } = people.people,
    f = people.frame(t) * rows * cols;
  return (y0: number, y1: number) => {
    const r0 = clamp(Math.floor((crop.y + y0 * crop.h) * rows), 0, rows - 1),
      r1 = clamp(Math.ceil((crop.y + y1 * crop.h) * rows), r0 + 1, rows);
    const out = new Float32Array(cols);
    for (let c = 0; c < cols; c++) {
      const x = clamp((crop.x + ((c + 0.5) / cols) * crop.w) * cols - 0.5, 0, cols - 1.001),
        i = Math.floor(x),
        m = x - i;
      for (let r = r0; r < r1; r++)
        out[c] += grid[f + r * cols + i] * (1 - m) + grid[f + r * cols + i + 1] * m;
      out[c] /= 255 * (r1 - r0);
    }
    return out;
  };
}

/* ---- other uses of the land ---- */

/** Before any word is known a syllable is an open mouth: an O as wide as it was long and as black as it was loud. */
export function mouths(
  syllables: Syllable[],
  now: number,
  level: number,
  perRow: number,
  limit: number,
) {
  const rows: Row[] = [];
  let set: Row | null = null;
  syllables.forEach((s, i) => {
    const before = syllables[i - 1];
    if (!set || set.items.length >= perRow || (before && s.start - before.end > 0.6)) {
      set = { height: 0, items: [] as Item[] };
      rows.push(set);
    }
    const live = i === syllables.length - 1 && s.open;
    const force = live ? Math.max(s.peak * 0.75, level) : s.peak;
    const age = now - s.start;
    const breath = live ? 1 : 0.5 + 0.5 * Math.exp(-(now - s.end) / 0.2);
    set.height = Math.max(set.height, ask(claim(force) * breath, limit) * arrive(age + 0.03));
    const long = (live ? age : s.end - s.start) / 0.16;
    set.items.push({
      index: -1,
      ink: s.ink,
      letters: [
        {
          text: "O",
          there: 1,
          width: Math.max(0.35, long ** 1.15),
          weight: heavy(force, live ? 0.4 + 0.6 * level : 0.7),
        },
      ],
    });
  });
  return rows.slice(-6);
}

/** The same word everywhere it was said, each in the shape of its own moment. Sound-alikes wait below it, thin and grey. */
export function places(list: Place[], age: number, caret: { at: number; on: boolean } | null) {
  return list.map((p, i) => {
    const letters: Letter[] = p.letters.map((l) => ({
      text: l.text,
      there: 1,
      width: l.pull,
      weight: p.off ? 0 : heavy(strength(p.word), l.loud),
    }));
    if (caret && !p.off)
      letters.splice(caret.at, 0, { text: "", weight: 0, caret: caret.on, there: 1, width: 0 });
    if (leftward(p.word.text)) letters.reverse();
    return {
      height:
        Math.max(claim(strength(p.word)) * 0.8, 0.11) *
        (p.off ? 0.45 : 1) *
        arrive(age - i * 0.035 + 0.05),
      items: [{ index: p.index, ink: p.off ? [0.5, 0.48, 0.45] : p.ink, letters }],
      fill: true,
    };
  });
}

/** All the words of the film, filling up as `progress` goes from 0 to 1. */
export function poster(
  rows: Part[][],
  inkOf: (index: number) => Ink,
  progress: number,
  count: number,
) {
  const head = progress * (count + 2);
  return rows
    .map((words) => {
      const items = words
        .filter((w) => w.index < head)
        .map((w) => {
          const there = clamp(head - w.index),
            force = strength(w.word);
          return {
            index: w.index,
            ink: inkOf(w.index),
            letters: w.letters.map((l) => ({
              text: l.text,
              there,
              width: l.base * (0.6 + 0.4 * l.loud) * (0.7 + 0.6 * force) * there,
              weight: heavy(force, l.loud),
            })),
          };
        });
      if (words.some((w) => leftward(w.word.text)))
        for (const it of items.reverse()) it.letters.reverse();
      const forces = words.map((w) => strength(w.word));
      const mean =
        Math.max(...forces) * 0.6 + (forces.reduce((a, f) => a + f, 0) / words.length) * 0.4;
      return {
        height: items.length ? (0.35 + 1.7 * mean ** 1.6) * clamp(head - words[0].index) : 0,
        items,
        fill: true,
      };
    })
    .filter((r) => r.items.length);
}

/* ---- dividing ---- */

/**
 * How tall each row really gets, as shares of the land. Rows stand on the ground and grow up, or hang from the sky.
 * When they ask for more than there is, they share it. Rows in front of the body share what is under the chin.
 */
function share(rows: Row[], frame: Frame) {
  const { W, H, land, chin, cover, limit } = frame;
  const gutter = Math.max(2, Math.round(Math.min(W, H) * 0.0075));
  const top = land.y0 * H,
    bottom = land.y1 * H - gutter / 2,
    room = bottom - top - gutter / 2;
  const live = rows.filter((r) => r.height > 0.004);
  live.sort((a, b) => Number(b.sky) - Number(a.sky)); // sky first. Inside each the order of speech stays
  const wanted = live.map((r) => r.height),
    total = wanted.reduce((a, h) => a + h, 0);
  const most = live.some((r) => r.fill) ? 1 : limit;
  const fair = wanted.map((h) => h * (live.some((r) => r.fill) || total > most ? most / total : 1));
  let heights = fair;

  // A letter taller than about nine times its width stops being a letter, so the row hands the rest to the others.
  const wide = ((land.x1 - land.x0) * W) / room;
  const tallest = live.map(
    (r) =>
      (9.5 * wide) /
      r.items.reduce(
        (a, it) => a + it.letters.reduce((b, l) => b + Math.min(1.6, l.width), 0),
        0.01,
      ),
  );
  if (live.length > 1)
    for (let pass = 0; pass < 2; pass++) {
      const spare = heights.reduce((a, h, i) => a + Math.max(0, h - tallest[i]), 0);
      if (spare < 0.002) break;
      const open = heights.reduce((a, h, i) => a + (h < tallest[i] ? h : 0), 0);
      if (!open) break;
      heights = heights.map((h, i) => (h < tallest[i] ? h * (1 + spare / open) : tallest[i]));
    }

  const isFront = (r: Row) => cover && !r.fill && !r.behind;
  const front = heights.reduce((a, h, i) => a + (isFront(live[i]) ? h : 0), 0);
  const under = Math.max(0.02, (bottom - chin * H) / room);
  if (front > under) {
    // The voice asked for this land, so what a chin takes from the rows in front goes to the rows behind.
    // They grow past their own share only when the whole line is loud enough to fill the picture.
    const rest = heights.reduce((a, h) => a + h, 0) - front,
      asked = wanted.reduce((a, h, i) => a + (isFront(live[i]) ? 0 : h), 0),
      left = 1 + (front - under) / Math.max(rest, 0.001),
      own = Math.max(1, asked / Math.max(rest, 0.001));
    const more = Math.min(left, own + (left - own) * smooth(0.8, 1.05, total / most));
    // Squeezed under a chin, a quiet row still needs enough height to be read.
    const least = Math.min(0.05, (0.7 * under) / live.filter(isFront).length);
    const small = heights.map((h, i) =>
        isFront(live[i]) ? Math.max(least, (h * under) / front) : 0,
      ),
      sum = small.reduce((a, h) => a + h, 0);
    heights = heights.map((h, i) => (isFront(live[i]) ? (small[i] * under) / sum : h * more));
  }

  const clear = heights.reduce((a, h, i) => a + (live[i].clear ? h : 0), 0),
    lowest = frame[live.find((r) => r.clear)?.clear ?? "brow"] * H,
    free =
      Math.max(0.12, (lowest - top) / room) *
      Math.max(1, ...live.map((r) => (r.clear ? (r.lift ?? 1) : 1)));
  if (clear > free) heights = heights.map((h, i) => h * (live[i].clear ? free / clear : 1));

  // A thin strip of film between the sky and the ground looks like a mistake. The sky closes it.
  const hung = heights.reduce((a, h, i) => a + (live[i].sky ? h : 0), 0);
  const gap = 1 - heights.reduce((a, h) => a + h, 0);
  if (hung && hung < 0.999 - gap && gap > 0) {
    const more = 1 + (gap * smooth(0.16, 0.08, gap)) / hung;
    heights = heights.map((h, i) => (live[i].sky ? h * more : h));
  }

  const tops: number[] = [];
  let y = top + gutter / 2;
  live.forEach((r, i) => {
    if (r.sky) {
      tops[i] = y;
      y += heights[i] * room;
    }
  });
  y = bottom - heights.reduce((a, h, i) => a + (live[i].sky ? 0 : h), 0) * room;
  live.forEach((r, i) => {
    if (!r.sky) {
      tops[i] = y;
      y += heights[i] * room;
    }
  });
  const seen = live.map((_, i) => {
    const all = cover?.(clamp(tops[i] / H), clamp((tops[i] + heights[i] * room) / H));
    return all
      ? all.subarray(Math.floor(land.x0 * all.length), Math.ceil(land.x1 * all.length))
      : null;
  });
  return { live, heights, wanted, fair, tops, seen, gutter, room };
}

/** Turns rows into cells of letters and bands of ground. */
export function divide(rows: Row[], frame: Frame, face: Letters) {
  const { W, H, land = NO_EDGES, left = 0 } = frame;
  const { live, heights, tops, seen, gutter, room } = share(rows, frame);
  const cells: Cell[] = [],
    bands: View["rows"] = [],
    x = land.x0 * W + left;
  live.forEach((r, i) => {
    const h = heights[i] * room,
      y0 = tops[i],
      last = i === live.length - 1;
    const behind = !!frame.cover && !r.fill && !!r.behind;
    if (h < 0.5 || (frame.cover && !behind && !r.fill && r.height > 0.07 && h < 0.018 * H)) return; // no land under the chin yet: the row waits
    const flood = 0.7 + 0.3 * smooth(0.12, 0.26, h / H);
    bands.push({
      y0: i ? y0 : y0 - gutter / 2,
      y1: last && !r.sky && land.y1 === 1 ? H + 1 : y0 + h + (last ? gutter / 2 : 0),
      behind,
      flood,
    });
    if (h < gutter + 2) return;
    setRow(
      r,
      {
        x: x + gutter / 2,
        y: y0 + gutter / 2,
        w: (land.x1 - land.x0) * W - left - gutter,
        h: h - gutter,
        gutter,
        seen: seen[i],
        behind,
      },
      face,
      cells,
    );
  });
  // Rows touch: no line of film may show between them.
  for (let i = 1; i < bands.length; i++)
    if (bands[i].y0 - bands[i - 1].y1 < 2) bands[i].y0 = bands[i - 1].y1;
  return { cells, rows: bands, filled: heights.reduce((a, h) => a + h, 0) };
}

/** Sets one row of words into a box. The film and the controls both use this. */
export function setRow(row: { items: Item[] }, box: RowBox, face: Letters, cells: Cell[]) {
  const { gutter } = box;
  // A lone stroke takes the width of a stroke. Everything else shares what is left.
  const count = row.items.reduce(
    (a, it) => a + it.letters.reduce((b, l) => b + Math.max(1, l.width), 0),
    0,
  );
  // The wider the letters, the wider the space between two words.
  const letter = box.w / Math.max(3, count + 0.4 * row.items.length);
  const wordGap = clamp(Math.min(gutter * 7, box.h * 0.4 + gutter), 0.42 * letter, 0.8 * letter);
  const widest = (0.5 * box.w) / Math.max(3, count);
  // The space before a word opens as the word arrives, so the row always touches both edges.
  const gaps = row.items.map((it, k) =>
    k
      ? wordGap *
        Math.min(
          ...[it, row.items[k - 1]].map((w) => Math.max(...w.letters.map((l) => l.there), 0)),
        )
      : 0,
  );
  let ask = 0,
    fixed = gaps.reduce((a, b) => a + b, 0);
  for (const it of row.items)
    for (const l of it.letters) {
      if ("caret" in l) {
        l.air = gutter;
        l.fixed = Math.max(5, box.h * 0.035) + 2 * gutter;
        fixed += l.fixed;
        continue;
      }
      const lone = l.text !== " " && face.glyph(l.text).lone;
      l.air =
        lone && /[\p{L}\p{N}]/u.test(l.text)
          ? Math.min(0.09 * box.h, widest * 0.3) * Math.max(0.35, 1 - l.weight)
          : 0;
      l.fixed = lone
        ? l.there *
          (Math.min(widest, loneStroke(face, l.text, l.weight, box.h, gutter)) *
            (/[!！]/.test(l.text) ? 1.15 : 1) +
            gutter +
            2 * l.air)
        : 0;
      if (lone) fixed += l.fixed;
      else ask += l.width;
    }
  const squeeze = Math.min(1, (box.w * (ask ? 0.45 : 1)) / Math.max(1, fixed));
  if (!ask) ask = 1;
  const room = box.w - fixed * squeeze;
  const place = seenWidth(box);
  let used = 0,
    shift = 0;
  row.items.forEach((item, k) => {
    shift += gaps[k] * squeeze;
    for (const l of item.letters) {
      const cell = {
        x: 0,
        y: box.y,
        w: 0,
        h: box.h,
        text: l.text,
        ink: item.ink,
        index: item.index,
        weight: l.weight,
      };
      if (l.fixed) {
        const air = (l.air ?? 0) * l.there * squeeze;
        cell.w = l.fixed * squeeze - gutter - 2 * air;
        cell.x = box.x + shift + place(used / ask) * room + gutter / 2 + air;
        shift += l.fixed * squeeze;
        if ("caret" in l) {
          cell.ink = l.caret ? [1, 0.98, 0.94] : [0.2, 0.18, 0.17];
        }
      } else {
        const a = place(used / ask) * room;
        used += l.width;
        cell.w = place(used / ask) * room - a - gutter;
        cell.x = box.x + shift + a + gutter / 2;
        if (cell.w >= 0.7) cell.weight = stroke(face, l, cell.w, box.h, gutter);
      }
      if (cell.w >= 0.7 && !item.unsaid) cells.push(cell);
    }
  });
}

// Letters are given equal amounts of width you can see, not equal width.
// Behind a head a letter gets wider until enough of it shows, so the word makes room for the person as they move.
function seenWidth({ seen, behind }: RowBox) {
  if (!seen || !behind) return (x: number) => x;
  const n = seen.length,
    sum = new Float32Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + 1 - 0.97 * seen[i];
  const all = sum[n];
  return (x: number) => {
    const want = x * all;
    let i = 0;
    while (i < n - 1 && sum[i + 1] < want) i++;
    return (i + (want - sum[i]) / (sum[i + 1] - sum[i])) / n;
  };
}

// Weight on the font's own axis, held back when black strokes would close the letter
// and held up when thin ones would vanish on a phone.
function stroke(face: Letters, letter: Letter, w: number, h: number, gutter: number) {
  const [thin, black] = stemRange(face, w / h, letter.text),
    { across, down } = face.glyph(letter.text);
  const most = Math.min((0.76 * w) / Math.max(across, 1.6), (0.8 * h) / Math.max(down, 2)) / h,
    least = Math.max(0.035 * h, gutter * 0.5) / h;
  const px = clamp(thin + letter.weight * (black - thin), least, Math.max(most, least * 0.6));
  return clamp((px - thin) / (black - thin));
}

function loneStroke(face: Letters, text: string, weight: number, h: number, gutter: number) {
  const [thin, black] = stemRange(face, 0.6, text);
  return Math.max((thin + weight * (black - thin)) * h, 0.035 * h, gutter * 0.5);
}
