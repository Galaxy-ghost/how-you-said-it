import type { actions } from "./actions.ts";
import type { State } from "./state.ts";
export type Slab = {
  id: string;
  text: string;
  weight: number;
  land: number;
  small?: string | null;
  tone?: string;
  hold?: boolean;
  field?: boolean;
  act?: () => void;
  warm?: (on: boolean) => void;
  voice?: boolean;
  pressed?: boolean;
  label?: string;
  rows?: number;
  progress?: number;
  off?: boolean;
};
/** `shapes` are as wide as the shape they stand for. `small` ones lie in rows where there is no room side by side. */
export type Group = Slab[] | { note: string } | { kind: "shapes" | "small" | "row"; slabs: Slab[] };
export type Told = {
  cover?: boolean;
  sky?: number;
  land?: number;
  rows?: [string, number][];
  text: string;
  acts?: Slab[];
  list?: Slab[][];
  lines?: [number, string][];
  wall?: string[];
  picked?: string;
  choose?: (name: string) => void;
};
export type Screen = {
  say: string;
  make: Group[];
  take?: Group[];
  lands: number[];
  takeLands?: number[];
  under?: string;
  lines?: number;
  told?: Told;
};
type Context = State & {
  how: string;
  do: typeof actions;
  playing: boolean;
  duration: number;
  shapes: { id: string; aspect: number; text: string; rows: number }[];
  languages: string[];
  language: string;
};
const slab = (id: string, text: string, more: Partial<Slab> = {}): Slab => ({
  id,
  text,
  land: 1,
  weight: 0.55,
  ...more,
});
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
const computer = (a: Context) => (a.phone ? "phone" : "computer");

const play = (a: Context) => slab("play", a.playing ? "Pause" : "Play", { act: a.do.toggle });
const sound = (a: Context) =>
  slab("sound", a.sound ? "Sound is on" : "Sound is off", {
    land: 1.2,
    act: a.do.sound,
    pressed: a.sound,
  });
const talk = (a: Context, more?: Partial<Slab>) =>
  slab("talk", a.ui === "talk" ? "Let go when you are done" : "Hold to talk", {
    land: 2,
    weight: 0.75,
    hold: true,
    voice: a.ui === "talk",
    ...more,
  });
const camera = (a: Context) =>
  slab("camera", "With camera", { land: 0.8, act: a.do.camera, pressed: a.camera, weight: 0.4 });
const open = (a: Context, text = "Another video") => slab("open", text, { act: a.do.pick });
const video = (a: Context) =>
  slab("video", a.film.source?.canEncode ? "Take the video" : "What you can take", {
    tone: "hot",
    land: 2.6,
    weight: 0.85,
    act: a.do.save,
  });
const others = (a: Context) => [
  slab("only-sound", "Only the sound", {
    off: !a.film.source?.hasAudio,
    act: a.do.saveSound,
    weight: 0.4,
  }),
  slab("subtitles", "The subtitles", {
    off: !a.film.take.words.length,
    act: a.do.saveSubtitles,
    weight: 0.4,
  }),
  slab("every-word", "Every word", {
    off: !a.film.take.words.length,
    act: a.do.saveWords,
    weight: 0.4,
  }),
];
const shapes = (a: Context): Group => ({
  kind: "shapes",
  slabs: a.shapes.map(({ id, text, aspect, rows }) =>
    slab(`shape-${id}`, text, {
      land: aspect,
      rows,
      weight: 0.5,
      pressed: a.film.shape.name === id,
      act: () => a.do.shape(id),
      label: `Shape: ${text.toLowerCase()}`,
    }),
  ),
});
// Things few people need. Dark land keeps the eye on the film and on what to do next.
const seldom = (slabs: Slab[]): Group => ({
  kind: "small",
  slabs: slabs.map((s) => ({ ...s, tone: "quiet" })),
});
// A phone has room for these side by side, a column on a computer has not.
const few = (a: Context, slabs: Slab[]): Group => ({ kind: a.phone ? "row" : "small", slabs });
const back = (a: Context, text = "Back to the film") => slab("back", text, { act: a.do.back });
const credit = { note: "credit" };
const done = (small: string) =>
  slab("progress", "Saved", { tone: "black", land: 2.4, progress: 1, small });

/* ---- each state ---- */

const arrival = (a: Context): Screen => ({
  say:
    a.said ??
    `Captions shaped by your voice. Free, no account. Your video never leaves this ${computer(a)}.`,
  make: [
    [
      slab("open", "Open a video", {
        tone: "hot",
        land: 3,
        weight: 0.85,
        small: a.phone ? null : "or drop it anywhere",
        act: a.do.pick,
      }),
    ],
    a.phone
      ? [
          talk(a, { land: 1.8 }),
          camera(a),
          slab("sound", a.sound ? "Sound is on" : "Hear them", {
            land: 1,
            act: a.do.sound,
            pressed: a.sound,
            voice: !a.sound,
          }),
        ]
      : [talk(a, { land: 2.4, small: "or hold the space bar" }), camera(a)],
    ...(a.phone
      ? []
      : [
          [
            slab("sound", a.sound ? "Sound is on" : "Hear them", {
              land: 1.5,
              act: a.do.sound,
              pressed: a.sound,
              voice: !a.sound,
            }),
          ],
        ]),
    credit,
  ],
  lands: a.phone ? [1.2, 1] : [3, 2.2, 1.5],
});

const ready = (a: Context): Screen => {
  const help = a.phone
    ? "Tap a word to fix it. Pull it up to make it louder."
    : "Click a word to fix it. Pull it up to make it louder.";
  if (a.phone)
    return {
      say: a.said ?? help,
      make: a.more
        ? [
            shapes(a),
            others(a),
            [
              open(a),
              slab("again", "Heard it wrong", { act: a.do.again }),
              slab("names", "Names it knows", { act: a.do.names }),
            ],
            [talk(a), camera(a), slab("less", "Back", { act: a.do.less, land: 0.9 })],
          ]
        : [
            [play(a), sound(a), slab("more", "More", { act: a.do.more, land: 0.9 })],
            [talk(a, { land: 1.3 }), video(a)],
          ],
      lands: a.more ? [1, 1, 1, 1] : [1, 1.15],
      lines: a.more ? 4 : 2,
    };
  const more = seldom([
    open(a),
    slab("again", "Heard it wrong", { act: a.do.again }),
    slab("names", "Names it knows", { act: a.do.names }),
  ]);
  return {
    say: a.said ?? help,
    make: [[play(a), sound(a)], shapes(a), [talk(a), camera(a)], more],
    take: [[video(a)], seldom(others(a))],
    lands: [0.75, 0, 1.15, 1.2],
    takeLands: [2.3, 1.2],
    under: "bricks",
  };
};

const wait = (a: Context): Screen => {
  if (!a.wait) throw new Error("No listening progress");
  const { stage, p, again } = a.wait,
    size = Math.round(a.wait.total / 1e6);
  const says = {
    fetch: [
      "Fetch\u00ading",
      `${Math.round(p * size)} of ${size} MB. This is the part that listens. It comes once and stays on this ${computer(a)}.`,
    ],
    listen: [
      "Listen\u00ading",
      `${clock(p * a.duration)} of ${clock(a.duration)} heard. Words take the place of the open mouths.`,
    ],
    people: ["Finding people", "So they can stand in front of the words."],
  }[stage];
  const stop = slab("stop", "Stop", { act: a.do.stop, weight: 0.4 });
  return {
    say:
      a.said ??
      (!a.film.source?.canEncode
        ? "This browser cannot save video. You can take the sound, words and subtitles."
        : again
          ? "The words you have stay until the new ones come."
          : stage === "fetch"
            ? "Every O is a sound in your video. The words come next."
            : stage === "listen"
              ? "You can fix words while it listens."
              : "All the words are here."),
    make: [
      [slab("progress", says[0], { tone: "black", land: 3.2, progress: p, small: says[1] })],
      ...(a.phone ? [[play(a), sound(a), stop]] : [[play(a), sound(a)], [stop]]),
    ],
    lands: a.phone ? [1.5, 1] : [3, 1, 0.6],
    lines: 3,
  };
};

const tryAgain = (a: Context) => [[talk(a)], [camera(a), open(a, "Open a video"), back(a)]];
const TRY = { lands: [1.7, 1] };

export const SCREENS: Record<State["ui"], (a: Context) => Screen> = {
  arrival,
  ready,
  wait,

  asking: (a: Context) => ({
    say: "",
    make: tryAgain(a),
    ...TRY,
    told: {
      sky: 1,
      rows: [
        ["Your browser", 0.3],
        ["asks first", 0.75],
      ],
      text: `Say yes to the ${a.camera ? "camera and microphone" : "microphone"}, then hold and talk.`,
    },
  }),
  denied: (a: Context) => ({
    say: "",
    make: tryAgain(a),
    ...TRY,
    told: {
      sky: 0.8,
      rows: [
        [a.camera ? "The camera or microphone is" : "The microphone is", 0.4],
        ["blocked", 0.85],
      ],
      text: a.camera
        ? "Allow the camera and microphone in your browser settings, then hold again."
        : a.phone
          ? "Allow the microphone for this page in your browser settings, then hold again."
          : "Click the icon beside the web address, allow the microphone, then hold again.",
    },
  }),
  short: (a: Context) => ({
    say: "",
    make: tryAgain(a),
    ...TRY,
    told: {
      sky: 3,
      rows: [
        ["Too", 0.62],
        ["short", 0],
      ],
      text: "Hold it down for as long as you talk.",
    },
  }),
  silent: (a: Context) => ({
    say: "",
    make: tryAgain(a),
    ...TRY,
    told: {
      sky: 5,
      rows: [["Nobody spoke", 0]],
      text: "Check that the right microphone is on and not muted, then hold and talk.",
    },
  }),
  talk: (a: Context) => ({
    say: "Loud is tall. Long is wide.",
    make: [[talk(a, { land: 9, tone: "hot" })]],
    lands: [1],
  }),

  fix: (a: Context) => {
    if (!a.fix) throw new Error("No spelling selected");
    const { same, only, picked, typed } = a.fix,
      n = same.length + picked.length,
      wide = a.phone || a.how === "under";
    const spelling = { text: "", weight: 0, id: "spelling", field: true, land: 2.2 },
      leave = slab("fix-stop", "Leave it", { act: a.do.fixStop, weight: 0.4 });
    const change = slab("fix-all", n > 1 ? `Change all ${n}` : "Change it", {
      tone: "hot",
      land: 2,
      weight: 0.8,
      act: a.do.fixAll,
      off: !typed,
    });
    const one =
      n > 1 ? [slab("fix-one", "Only this one", { act: a.do.fixOne, warm: a.do.fixOnly })] : [];
    return {
      say: only
        ? "Small words change one at a time."
        : `Heard ${same.length} ${plural(same.length, "time")}.${same.length > 1 ? " All of them change." : ""} It will know next time.${a.fix.alike.length > picked.length ? " The grey ones sound like it." : ""}`,
      make: wide
        ? [[spelling], [change, ...one, leave]]
        : [[spelling], [change], one, [leave]].filter((line) => line.length),
      lands: wide ? [1, 1.4] : n > 1 ? [0.5, 1.6, 0.9, 0.7] : [0.4, 1.6, 0.7],
      under: "column",
    };
  },

  names: (a: Context) => ({
    say: "",
    make: [[back(a)], [slab("again", "Heard it wrong", { act: a.do.again, weight: 0.4 })]],
    lands: [1.4, 1],
    told: a.names.length
      ? {
          cover: true,
          rows: [["Names it knows", 0.5]],
          text: `Fixed once, right every time. They are kept on this ${computer(a)} only.`,
          list: a.names.map((n) => [
            slab(`heard-${n.heard}`, n.heard, { tone: "black thin", weight: 0.05, land: 1.2 }),
            slab(`text-${n.heard}`, n.text, { tone: "black", weight: 0.8, land: 2 }),
            slab(`forget-${n.heard}`, "Forget", {
              land: 0.6,
              weight: 0.4,
              act: () => a.do.forget(n.heard),
              label: `Forget ${n.text}`,
            }),
          ]),
        }
      : {
          sky: 2,
          rows: [["No names yet", 0.3]],
          text: `Fix a word once and it is kept here, on this ${computer(a)} only.`,
        },
  }),

  again: (a: Context) => ({
    say: "",
    make: [
      [back(a, "Leave it")],
      [slab("names", "Names it knows", { act: a.do.names, weight: 0.4 })],
    ],
    lands: [1.4, 1],
    told: {
      cover: true,
      land: a.phone ? 2.1 : 1.5,
      acts: [
        slab("harder", "Listen harder", {
          tone: "hot",
          weight: 0.9,
          land: 3,
          act: a.do.harder,
          small: "For noise, music and accents. 215 MB the first time, and slower.",
        }),
      ],
      text: `It heard ${a.language}. If that is wrong, choose the right one and it listens again.`,
      wall: a.languages,
      picked: a.language,
      choose: a.do.language,
    },
  }),

  saving: (a: Context) => ({
    say: a.phone
      ? "Keep this page open."
      : "Keep this page open. Every word appears as its part is written.",
    make: [
      [
        slab("progress", "Sav\u00ading", {
          tone: "black",
          land: 3.2,
          progress: a.job.p,
          small: `${Math.round(a.job.p * 100)}%, ${a.job.size}. ${a.job.left}`,
        }),
      ],
      [slab("stop", "Stop", { act: a.do.stopSaving })],
    ],
    lands: a.phone ? [1.6, 1] : [2.6, 1],
    lines: 3,
  }),
  saved: (a: Context) => ({
    say: "This is every word, in one picture.",
    make: [
      [
        done(
          `${a.job.name} (${a.job.bytes}) is in your downloads. ${a.job.size}, ${Math.round(a.duration)} seconds.`,
        ),
      ],
      [
        slab("every-word", "Keep this picture too", {
          tone: "hot",
          land: 2,
          weight: 0.8,
          act: a.do.saveWords,
        }),
      ],
      [back(a), slab("open", "Another video", { act: a.do.pick })],
    ],
    lands: [2, 1.3, 1],
    lines: 3,
  }),
  words: (a: Context) => ({
    say: "This is every word, in one picture.",
    make: [[done(`${a.job.name} (${a.job.bytes}) is in your downloads.`)], [back(a)]],
    lands: [1.7, 1],
    lines: 3,
  }),
  sound: (a: Context) => ({
    say: "Only the sound, as it was.",
    make: [
      [
        done(
          `${a.job.name} (${a.job.bytes}) is in your downloads. ${Math.round(a.duration)} seconds.`,
        ),
      ],
      few(a, [
        back(a),
        slab("subtitles", "The subtitles", {
          off: !a.film.take.words.length,
          act: a.do.saveSubtitles,
          weight: 0.4,
        }),
      ]),
    ],
    lands: [1.7, 1],
    lines: 3,
  }),
  subtitles: (a: Context) => ({
    say: "",
    make: [
      [
        done(
          `${a.job.name} (${a.job.bytes}) is in your downloads. Most video sites and players can read it.`,
        ),
      ],
      [back(a)],
    ],
    lands: [1.7, 1],
    lines: 3,
    told: {
      cover: true,
      rows: [["Only the words", 0]],
      text: "The same words with nobody saying them.",
      lines: a.lines,
    },
  }),

  model: (a) => ({
    say: "",
    make: [[slab("retry", "Try again", { tone: "hot", act: a.do.retry })], [back(a)]],
    lands: [2, 1],
    told: {
      cover: true,
      rows: [
        ["Could not load", 0.4],
        ["the listener", 0.8],
      ],
      text: "Check your connection or allow the model download, then try again. Your film stays here.",
    },
  }),
  memory: (a) => ({
    say: "",
    make: [[back(a)], [slab("retry-save", "Try again", { tone: "hot", act: a.do.retrySave })]],
    lands: [1, 1],
    told: {
      cover: true,
      rows: [["Could not save", 0.75]],
      text: "There may not be enough memory or space. Close other tabs, free up space or choose a smaller shape.",
    },
  }),
  long: (a) => ({
    say: a.said ?? "",
    make: [[slab("continue", "Keep going", { tone: "hot", act: a.do.continue })], [back(a)]],
    lands: [2, 1],
    told: {
      cover: true,
      rows: [["A long film", 0.7]],
      text: "Keep this page open while it listens. The picture shows the first 200 words, and the subtitles keep them all.",
    },
  }),
  unreadable: (a: Context) => ({
    say: "",
    make: [
      [slab("open", "Open another", { tone: "hot", act: a.do.pick, weight: 0.8, land: 2 })],
      [back(a)],
    ],
    lands: [2, 1],
    told: {
      sky: 0.7,
      rows: [
        ["Cannot read", 0.75],
        ["this file", 0.3],
      ],
      text: "It is not a video this browser knows. Save it as MP4 and open it again.",
    },
  }),
  mute: (a: Context) => ({
    say: "",
    make: [
      [slab("open", "Open another", { tone: "hot", act: a.do.pick, weight: 0.8, land: 2 })],
      [talk(a), back(a)],
    ],
    lands: [2, 1.4],
    told: {
      sky: 2.4,
      rows: [
        ["No sound", 0],
        ["in this video", 0],
      ],
      text: "There is no voice to shape the words. Open another video, or hold and talk.",
    },
  }),
  unsaveable: (a: Context) => ({
    say: "",
    make: [few(a, others(a)), [back(a)]],
    lands: [1.6, 1],
    told: {
      sky: 0.7,
      rows: [
        ["This browser", 0.3],
        ["cannot save video", 0.7],
      ],
      text: "Open this page in a new Chrome, Edge or Safari. The sound, the subtitles and the picture of the words work here.",
    },
  }),
};
