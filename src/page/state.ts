import type { Correction } from "../engine/corrections.ts";
import type { startMic } from "../engine/mic.ts";
import type { Shape, Source } from "../engine/source.ts";
import type { People, Take } from "../score.ts";
import type { Place, View } from "../type/land.ts";
import type { Ink, Part } from "../type/lines.ts";
import type { picture } from "../type/picture.ts";
import type { Room } from "./rooms.ts";

export type Wait = {
  stage: "fetch" | "listen" | "people";
  harder: boolean;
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
  | "memory"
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
  change: { push: number } | { text: string; all: boolean };
};
export type State = {
  ui: UI;
  base: "arrival" | "ready";
  since: number;
  phone: boolean;
  room: Room;
  view: View;
  pic: ReturnType<typeof picture>;
  started: boolean;
  take: Take;
  original: Take;
  rules: Correction[];
  source: Source | null;
  people: People | null;
  shape: Shape;
  limit: number;
  reached: number;
  languageCode: string;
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
  edits: Edit[];
  undo: (() => void)[];
  dirty: boolean;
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
export const empty = (duration: number): Take => ({
  words: [],
  duration,
  envelope: new Float32Array(),
  medianHz: null,
});
export let app: State;
export function init(pic: State["pic"], room: Room) {
  app = {
    pic,
    room,
    ui: "arrival",
    base: "arrival",
    since: 0,
    phone: innerWidth < 760,
    started: false,
    view: { cells: [], rows: [] },
    take: empty(29),
    original: empty(29),
    rules: [],
    source: null,
    people: null,
    shape: { name: "film", width: 960, height: 720 },
    limit: 1,
    reached: -1,
    languageCode: "en",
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
    edits: [],
    undo: [],
    dirty: false,
    hover: -1,
    keyboard: false,
  };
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
  const { source, limit, languageCode, base, talk, reached } = app;
  const film = talk?.camera
    ? talk.preview.videoWidth / talk.preview.videoHeight
    : source
      ? source.width / source.height
      : 4 / 3;
  const k = calm.matches || reached < 0 ? 1 : clamp((seconds() - reached) / 0.5);
  const reach = source?.hasVideo && reached === Infinity ? 0.42 : 1 - 0.58 * (1 - k) ** 3;
  return {
    film,
    limit,
    language: languageCode,
    calm: calm.matches,
    free: base === "arrival",
    reach,
  };
}
