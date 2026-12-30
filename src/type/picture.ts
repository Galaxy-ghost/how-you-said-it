import type { Painter, People, Take } from "../score.ts";
import { lettersFor } from "./fonts.ts";
import { Heads } from "./heads.ts";
import {
  coverAt,
  divide,
  landAspect,
  landOf,
  planLines,
  type Row,
  spoken,
  type View,
} from "./land.ts";
import { breakLine, INKS, type Line, letters, type Placed, phrases, rgb } from "./lines.ts";
import { Stage } from "./stage.ts";

const ground = rgb("#0c0a09");
type Settings = {
  film: number;
  limit: number;
  calm: boolean;
  language: string;
  free: boolean;
  reach: number;
  finding: boolean;
};
type Overlay = {
  set: Row[];
  whole?: boolean;
  top?: number;
  bottom?: number;
  left?: number;
  limit?: number;
};
type Display = { rows?: Overlay; view?: View; mirror?: boolean; hover?: number; filmOn?: number };
const touched = rgb("#fffaf0");

export function picture(canvas: HTMLCanvasElement, settings: Settings) {
  return new Picture(canvas, settings);
}

class Picture implements Painter {
  readonly stage: Stage;
  readonly canvas: HTMLCanvasElement;
  settings: Settings;
  lines: Line[] = [];
  private at: Placed[] = [];
  private planned: Line[] = [];
  private first = -1;
  private frames = -1;
  private take?: Take;
  private heads: Heads | null = null;
  private maskTime = -1;
  constructor(canvas: HTMLCanvasElement, settings: Settings) {
    this.stage = new Stage(canvas);
    this.canvas = canvas;
    this.settings = settings;
  }
  get aspect() {
    return this.canvas.width / this.canvas.height;
  }
  get land() {
    return landOf(this.aspect, this.settings.free ? false : undefined);
  }
  resize(width: number, height: number) {
    if (width / height !== this.aspect) this.reset();
    this.stage.resize(width, height);
  }
  configure(next: Settings) {
    const old = this.settings;
    if (next.limit !== old.limit) this.first = -1;
    if (next.free !== old.free || next.film !== old.film) this.reset();
    this.settings = next;
  }
  private reset() {
    this.heads = null;
    this.first = -1;
    this.maskTime = -1;
  }
  prepare(take: Take, people: People | null) {
    if (this.take?.words !== take.words) {
      this.lines = phrases(take.words);
      this.at = this.lines.flatMap((l) => l.words);
      this.first = -1;
    }
    this.take = take;
    if ((this.heads?.people ?? null) !== people) {
      this.heads = people ? new Heads(people, (t) => this.crop(t)) : null;
      this.first = -1;
      this.maskTime = -1;
    }
  }
  touch(i: number) {
    const part = this.at[i];
    if (!part) return;
    part.letters = letters(part.word);
    for (const line of this.planned)
      for (const p of line.words) if (p.index === i) p.letters = part.letters;
  }
  ink(i: number) {
    return this.at[i]?.ink ?? INKS[2];
  }
  crop(t: number) {
    const { film } = this.settings,
      aspect = this.aspect;
    if (aspect >= film) {
      const h = film / aspect;
      return { x: 0, w: 1, h, y: Math.min(0.045, 1 - h) };
    }
    const w = aspect / film,
      middle = (this.land.x0 + this.land.x1) / 2;
    const center = this.heads && this.heads.frame(t) >= 0 ? this.heads.center(t) : 0.5;
    return { y: 0, h: 1, w, x: Math.min(1 - w, Math.max(0, center - w * middle)) };
  }
  private frame(t: number, W: number, H: number) {
    const { heads, land, settings } = this;
    const known = heads && heads.frame(t) >= 0;
    return {
      W,
      H,
      land,
      limit: settings.limit,
      ...(known ? heads.at(t) : { chin: 0, brow: 1, crown: 1 }),
      cover: known ? coverAt(heads, t, this.crop(t)) : null,
    };
  }
  chin(t: number) {
    return this.heads && this.heads.frame(t) >= 0 ? this.heads.at(t).chin : 0.5;
  }
  private near(t: number) {
    const { lines, heads, settings, aspect } = this;
    let lo = 0,
      hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (lines[mid].start <= t + 0.05) lo = mid + 1;
      else hi = mid;
    }
    // Include a neighbour on either side so the cut between lines is independent of seek order.
    const first = Math.max(0, lo - 2),
      frames = heads?.people.frames ?? 0;
    if (
      this.first === first &&
      (this.frames === frames ||
        (heads &&
          (heads.people.frameAt(lines[first + 3]?.exit ?? Infinity) + 48 < this.frames ||
            heads.frame(lines[first]?.start ?? 0) < 0)))
    )
      return;
    const width = landAspect(aspect, settings.limit, settings.free ? false : undefined);
    const set = lines.slice(first, first + 4).map((line) => breakLine(line, width));
    const cache = new Map<number, ReturnType<Picture["frame"]>>();
    planLines(
      set,
      heads,
      (time) => {
        const found = cache.get(time);
        if (found) return found;
        const frame = this.frame(time, 1600, 1600 / aspect);
        cache.set(time, frame);
        return frame;
      },
      settings,
    );
    for (const line of set)
      for (const p of line.words) {
        const original = this.at[p.index];
        p.word = original.word;
        p.letters = original.letters;
      }
    this.planned = set;
    this.first = first;
    this.frames = frames;
  }
  view(t: number, rows?: Overlay) {
    if (!rows) this.near(t);
    const { width: W, height: H } = this.canvas;
    const frame = this.frame(t, W, H);
    const waiting = this.settings.finding && this.heads && this.heads.frame(t) < 0;
    frame.limit *= waiting ? 0.42 : this.settings.reach;
    if (rows) Object.assign(frame, { cover: null, limit: rows.limit ?? 1 });
    if (rows?.whole)
      Object.assign(frame, {
        land: { x0: 0, x1: 1, y0: rows.top ?? 0, y1: rows.bottom ?? 1 },
        left: rows.left ?? 0,
      });
    const said =
      rows?.set ?? spoken(this.planned, t, { limit: frame.limit, calm: this.settings.calm });
    // Nobody can stand in front of a row before they are found, so until then every row stays low, away from faces.
    const set = waiting
      ? said.map((r) => ({ ...r, sky: false, behind: false, clear: undefined }))
      : said;
    return divide(set, frame, lettersFor(this.settings.language));
  }
  draw(
    t: number,
    frame: CanvasImageSource | null,
    take: Take,
    people: People | null,
    display: Display = {},
  ) {
    this.prepare(take, people);
    const view = display.view ?? this.view(t, display.rows);
    if (display.hover !== undefined && display.hover >= 0)
      for (const c of view.cells) if (c.index === display.hover) c.ink = touched;
    if (frame) this.stage.setFilm(frame as TexImageSource);
    if (t !== this.maskTime) {
      const mask = people?.cutout(t);
      this.stage.setCover(mask?.alpha ?? null, mask?.width ?? 0, mask?.height ?? 0);
      this.maskTime = mask ? t : -1;
    }
    this.stage.draw(
      view,
      {
        crop: this.crop(t),
        filmOn: display.filmOn ?? (frame ? 1 : 0),
        ground,
        mirror: display.mirror ?? false,
      },
      lettersFor(this.settings.language),
    );
    return view;
  }
  destroy() {
    this.stage.destroy();
  }
}
