import type { Cutout, People } from "../score.ts";

export const height = 192;
const cols = 32,
  rows = 24,
  cells = cols * rows;

export type FilmFrame = {
  start: number;
  end: number;
  cut: boolean;
  runs: Uint8Array<ArrayBuffer>;
};

// Alternating background and foreground lengths. A 255 continues the current run.
export function packMask(mask: Uint8Array) {
  const runs: number[] = [];
  let count = 0,
    value = 0;
  const last = mask.lastIndexOf(1);
  for (let i = 0; i <= last; i++) {
    const pixel = mask[i];
    if (pixel !== value) {
      runs.push(count);
      value = pixel;
      count = 0;
    }
    if (++count === 255) {
      runs.push(count);
      count = 0;
    }
  }
  if (value) runs.push(count);
  return new Uint8Array(runs);
}

function foreground(runs: Uint8Array, visit: (start: number, end: number) => void) {
  let at = 0,
    person = false;
  for (const length of runs) {
    if (person) visit(at, at + length);
    at += length;
    if (length < 255) person = !person;
  }
}

export class Cutouts implements People {
  cols = cols;
  rows = rows;
  cuts: number[] = [];
  film: FilmFrame[] = [];
  width: number;
  fps: number;
  private grid = new Uint8Array(cells * 256);

  constructor(width: number, fps: number) {
    this.width = width;
    this.fps = fps;
  }

  get frames() {
    return this.film.length;
  }
  get cover() {
    return this.grid.subarray(0, this.frames * cells);
  }

  append(frame: FilmFrame) {
    const offset = this.frames * cells;
    if (offset === this.grid.length) {
      const next = new Uint8Array(offset * 2);
      next.set(this.grid);
      this.grid = next;
    }
    if (frame.cut) this.cuts.push(this.frames);
    this.film.push(frame);
    const w = this.width / cols,
      h = height / rows;
    const cell = this.grid.subarray(offset, offset + cells);
    foreground(frame.runs, (start, end) => {
      for (let i = start; i < end; ) {
        const x = i % this.width;
        const length = Math.min(end - i, w - (x % w));
        cell[Math.floor(i / (this.width * h)) * cols + Math.floor(x / w)] += length;
        i += length;
      }
    });
    const blend = frame.cut ? 1 : 1 - Math.exp(-(frame.end - frame.start) / 0.09);
    for (let i = 0; i < cells; i++) {
      const old = this.grid[offset - cells + i] ?? 0;
      cell[i] = Math.round(old + blend * ((255 * cell[i]) / (w * h) - old));
    }
  }

  timeAt(frame: number) {
    if (frame === this.frames) return this.film.at(-1)?.end ?? 0;
    return this.film[frame]?.start ?? Infinity;
  }
  frameAt(t: number) {
    // Browser mediaTime has microsecond precision. A rounded timestamp still belongs to that frame.
    const through = t + 0.000001;
    let lo = 0,
      hi = this.frames;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.film[mid].start <= through) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }
  cutout(t: number): Cutout | null {
    const frame = this.film[this.frameAt(t)];
    if (!frame?.runs.length || t >= frame.end) return null;
    const width = this.width;
    const alpha = new Uint8Array(width * height);
    foreground(frame.runs, (a, b) => alpha.fill(255, a, b));
    return { width, height, alpha };
  }
}

const version = 1,
  header = 16,
  entry = 20;
export function packPeople(people: People): Blob {
  if (!(people instanceof Cutouts)) throw new TypeError("Expected a film from findPeople.");
  const data = new DataView(new ArrayBuffer(header + people.frames * entry));
  data.setUint16(0, version);
  data.setUint16(2, people.width);
  data.setFloat64(4, people.fps);
  data.setUint32(12, people.frames);
  const parts: BlobPart[] = [data];
  for (const [i, frame] of people.film.entries()) {
    const at = header + i * entry;
    data.setFloat64(at, frame.start);
    data.setFloat64(at + 8, frame.end);
    data.setInt32(at + 16, frame.cut ? -frame.runs.length - 1 : frame.runs.length);
    parts.push(frame.runs);
  }
  return new Blob(parts, { type: "application/octet-stream" });
}

export async function unpackPeople(blob: Blob): Promise<People> {
  const data = new DataView(await blob.arrayBuffer());
  const width = data.getUint16(2),
    fps = data.getFloat64(4),
    frames = data.getUint32(12);
  let pos = header + frames * entry;
  if (
    data.getUint16(0) !== version ||
    (width !== 320 && width !== 192) ||
    !(fps > 0) ||
    pos > blob.size
  )
    throw new Error("Invalid people file.");
  const people = new Cutouts(width, fps);
  for (let i = 0; i < frames; i++) {
    const at = header + i * entry;
    const length = data.getInt32(at + 16);
    const runs = new Uint8Array(data.buffer, pos, length < 0 ? -length - 1 : length);
    people.append({
      start: data.getFloat64(at),
      end: data.getFloat64(at + 8),
      cut: length < 0,
      runs,
    });
    pos += runs.length;
  }
  return people;
}
