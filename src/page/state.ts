import type { Correction } from "../engine/corrections.ts";
import type { startMic } from "../engine/mic.ts";
import type { Shape, Source } from "../engine/source.ts";
import type { People, Take, Word } from "../score.ts";
import type { Place, View } from "../type/land.ts";
import type { Ink, Part } from "../type/lines.ts";
import type { picture } from "../type/picture.ts";
import type { Room } from "./rooms.ts";

export type Wait = {
  stage: "fetch" | "listen" | "people";
  mouths: Word[];
  preview?: Take;
  draft?: Film;
  total: number;
  p: number;
  again: boolean;
};
export type Fix = {
  index: number;
  resume: boolean;
  only: boolean;
  same: number[];
  alike: number[];
  picked: number[];
  list: Place[];
  typed: string;
  from: string;
  byKeyboard: boolean;
};
export type Output = "saved" | "words" | "sound" | "subtitles";
export type UI =
  | Output
  | "arrival"
  | "ready"
  | "wait"
  | "asking"
  | "denied"
  | "short"
  | "silent"
  | "talk"
  | "fix"
  | "names"
  | "again"
  | "saving"
  | "unreadable"
  | "mute"
  | "unsaveable"
  | "model"
  | "saveError"
  | "long";
export type Level = { t: number; v: number; hz: number | null };
export type Talk = {
  samples: Level[];
  mic: Awaited<ReturnType<typeof startMic>>;
  from: number;
  camera: boolean;
  preview: HTMLVideoElement;
};
export type Edit = {
  start: number;
  heard: string;
  // The hearing of the name this spelling taught the app. Forgetting the name drops the edit.
  rule?: string;
  change: { push: number } | { text: string; all: boolean };
};
export type Film = {
  base: "arrival" | "ready";
  take: Take;
  original: Take;
  source: Source | null;
  people: People | null;
  shape: Shape;
  limit: number;
  languageCode: string;
  edits: Edit[];
  undo: (() => void)[];
  dirty: boolean;
  previous?: { film: Film; time: number };
};
export type State = {
  ui: UI;
  since: number;
  phone: boolean;
  room: Room;
  view: View;
  pic: ReturnType<typeof picture>;
  started: boolean;
  current: Film;
  readonly film: Film;
  reached: number;
  sound: boolean;
  camera: boolean;
  more: boolean;
  said: string | null;
  names: Correction[];
  lines: [number, string][];
  wait: Wait | null;
  fix: Fix | null;
  talk: Talk | null;
  job: {
    kind: Output;
    rows: Part[][];
    bars: { v: number; ink: Ink }[];
    p: number;
    size: string;
    name: string;
    bytes: string;
    left: string;
    file: File | null;
  };
  operation: AbortController;
  hover: number;
  keyboard: boolean;
};
export const seconds = () => performance.now() / 1000;
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const clock = (t: number) =>
  `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export const calm = matchMedia("(prefers-reduced-motion: reduce)");
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Node[]
) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
export function $(id: string) {
  const e = document.getElementById(id);
  if (!e) throw new Error(id);
  return e;
}
export const canvas = $("picture") as HTMLCanvasElement;
export const fileInput = $("file") as HTMLInputElement;
export const slider = $("reel").querySelector("input") as HTMLInputElement;
export const video = el("video", { loop: true, muted: true, playsInline: true, preload: "auto" });
const empty = (duration: number): Take => ({
  words: [],
  duration,
  envelope: new Float32Array(),
  medianHz: null,
});
export function newFilm(source: Source | null, shape: Shape, recorded: boolean): Film {
  const take = empty(source?.duration ?? 29);
  return {
    base: source ? "ready" : "arrival",
    take,
    original: take,
    source,
    shape,
    people: null,
    limit: 1,
    languageCode: "en",
    edits: [],
    undo: [],
    dirty: recorded,
  };
}
export let app: State;

// Open mouths belong only to the listening preview.
export function prepare() {
  const { wait, film } = app;
  if (wait)
    wait.preview = wait.mouths.length
      ? { ...film.take, words: film.take.words.concat(wait.mouths) }
      : undefined;
  app.pic.prepare(wait?.preview ?? film.take, film.people);
}
export function init(pic: State["pic"], room: Room) {
  app = {
    pic,
    room,
    ui: "arrival",
    since: 0,
    phone: innerWidth < 760,
    started: false,
    view: { cells: [], rows: [] },
    current: newFilm(null, { name: "film", width: 960, height: 720 }, false),
    get film() {
      return this.wait?.draft ?? this.current;
    },
    reached: -1,
    sound: false,
    camera: false,
    more: false,
    said: null,
    names: [],
    lines: [],
    wait: null,
    fix: null,
    talk: null,
    job: {
      kind: "saved",
      rows: [],
      bars: [],
      p: 0,
      size: "",
      name: "",
      bytes: "",
      left: "",
      file: null,
    },
    operation: new AbortController(),
    hover: -1,
    keyboard: false,
  };
}
export function unsaved(film: Film): boolean {
  return film.dirty || (!!film.previous && unsaved(film.previous.film));
}
export function begin() {
  app.operation.abort();
  app.operation = new AbortController();
  return app.operation.signal;
}
export const codes =
  "en es pt fr de it zh ja ko ar hi ru tr pl nl id vi tl uk sv sw th bn ur".split(" ");
export const languages = [
  "English",
  "Español",
  "Português",
  "Français",
  "Deutsch",
  "Italiano",
  "中文",
  "日本語",
  "한국어",
  "العربية",
  "हिन्दी",
  "Русский",
  "Türkçe",
  "Polski",
  "Nederlands",
  "Bahasa Indonesia",
  "Tiếng Việt",
  "Tagalog",
  "Українська",
  "Svenska",
  "Kiswahili",
  "ไทย",
  "বাংলা",
  "اردو",
];
export function settings() {
  const { talk, reached, wait } = app;
  const { source, limit, languageCode, base, people } = app.film;
  const film = talk?.camera
    ? talk.preview.videoWidth / talk.preview.videoHeight
    : source
      ? source.width / source.height
      : 4 / 3;
  const k = calm.matches || reached < 0 ? 1 : clamp((seconds() - reached) / 0.5);
  const reach = source?.hasVideo && wait && !people ? 0.42 : 1 - 0.58 * (1 - k) ** 3;
  return {
    film,
    limit,
    language: languageCode,
    calm: calm.matches,
    free: base === "arrival",
    reach,
    finding: !!wait,
  };
}
