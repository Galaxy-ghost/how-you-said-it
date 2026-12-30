import { applyCorrections, listCorrections } from "../engine/corrections.ts";
import { listen } from "../engine/listen.ts";
import { findPeople } from "../engine/people.ts";
import { openSource, type Source, shapes } from "../engine/source.ts";
import { measure, SAMPLE_RATE } from "../engine/voice.ts";
import type { Take, Word } from "../score.ts";
import { loadLetters } from "../type/fonts.ts";
import { decode } from "./decode.ts";
import { reapply } from "./fix.ts";
import { fit, render, show } from "./layout.ts";
import { player } from "./player.ts";
import { reel } from "./reel.ts";
import { $, app, begin, empty, seconds, type UI } from "./state.ts";

export const demoDownload = new AbortController();
let retry = { harder: false, language: undefined as string | undefined };
let samples: Float32Array | undefined;
let pending: UI | null = null;
let recorded = false;
export function finish(ui: UI, said: string | null) {
  app.wait = null;
  if (app.ui === "fix") {
    pending = ui;
    app.said = said;
    return;
  }
  show(ui, said);
}
export function resume() {
  const ui = pending ?? (app.wait ? "wait" : app.base);
  pending = null;
  show(ui, app.said);
}
export function stop() {
  app.operation.abort();
  app.original = { ...app.original, words: app.original.words.filter((w) => w.id >= 0) };
  app.take = reapply(app.original);
  finish(
    "ready",
    app.wait?.again
      ? "Stopped. The words are as they were."
      : "Stopped. The words so far are here.",
  );
}
// A voice without a film has no shape of its own, so it takes the shape of the screen.
function firstShape(source: Source) {
  const name = app.phone ? "tall" : source.hasVideo ? "film" : "wide";
  return shapes(source).find((s) => s.name === name) ?? shapes(source)[0];
}
export async function openFile(file: File, recording: boolean) {
  if (!file || app.ui === "saving" || app.talk) return;
  const signal = begin();
  pending = null;
  recorded = recording;
  $("tags").replaceChildren();
  app.job.file = null;
  player.pause();
  const source = await openSource(file).catch(() => null);
  if (signal.aborted) return;
  if (!source?.canDecode) {
    app.fix = null;
    app.wait = null;
    show("unreadable");
    return;
  }
  demoDownload.abort();
  const shape = firstShape(source) ?? { name: "film", width: source.width, height: source.height };
  Object.assign(app, {
    wait: null,
    fix: null,
    take: empty(source.duration),
    original: empty(source.duration),
    rules: listCorrections(),
    source,
    shape,
    people: null,
    limit: 1,
    base: "ready",
    edits: [],
    undo: [],
    dirty: recording,
    reached: source.hasVideo ? Infinity : -1,
    languageCode: "en",
  });
  samples = undefined;
  player.open(file);
  if (!source.hasAudio) {
    show("mute");
    return;
  }
  if (source.duration >= 1800) {
    show("long");
    return;
  }
  await transcribe(false, undefined, false);
}
export function retryListen() {
  return transcribe(
    retry.harder,
    retry.language,
    app.take.words.some((w) => w.id >= 0),
  );
}
export async function transcribe(harder: boolean, language: string | undefined, again: boolean) {
  const { source } = app;
  if (!source) return;
  retry = { harder, language };
  const signal = begin();
  const wait: NonNullable<typeof app.wait> = {
    stage: "fetch",
    p: 0,
    total: harder ? 215e6 : 90e6,
    harder,
    again,
  };
  app.wait = wait;
  player.play();
  show("wait");
  let lastRender = 0,
    progress = 0;
  function refresh() {
    if (app.ui === "wait" && seconds() - lastRender > 0.1) {
      render();
      lastRender = seconds();
    }
  }
  function publish(take: Take) {
    app.original = take;
    app.take = reapply(take);
    app.pic.prepare(app.take, app.people);
    reel();
  }
  let mouths: Word[] = [];
  try {
    if (!samples || !again) {
      const decoded = await decode(source, signal);
      signal.throwIfAborted();
      samples = decoded.audio;
      if (!again) {
        mouths = decoded.mouths;
        if (!mouths.length) {
          finish(recorded ? "silent" : "mute", null);
          return;
        }
        publish({ ...app.take, envelope: decoded.envelope, words: mouths });
      }
    }
  } catch (error) {
    // A worker that could not load has not tried to read the user's file.
    if (signal.aborted) return;
    const missing = error instanceof DOMException && error.name === "NetworkError";
    finish(missing ? "model" : "unreadable", null);
    return;
  }
  const audio = samples;
  const heard: Word[] = [];
  const words = listen(audio, {
    corrections: app.rules,
    signal,
    harder,
    language,
    onProgress(event) {
      if (signal.aborted) return;
      if (event.stage === "download") {
        if (event.total > 0) {
          wait.total = event.total;
          wait.p = Math.min(1, event.loaded / event.total);
        }
        if (wait.p >= 1) {
          wait.stage = "listen";
          wait.p = 0;
        }
      } else {
        wait.stage = "listen";
        wait.p = event.seconds / source.duration;
        if (event.language) app.languageCode = event.language;
        if (!again && event.words.length) {
          const start = event.words[0].start,
            end = event.words[event.words.length - 1].end;
          const batch = measure(
            audio.subarray(Math.floor(start * SAMPLE_RATE), Math.ceil(end * SAMPLE_RATE)),
            event.words.map((w) => ({ ...w, start: w.start - start, end: w.end - start })),
          );
          for (const w of batch.words)
            heard.push({ ...w, id: heard.length, start: w.start + start, end: w.end + start });
          const partial = applyCorrections({ ...app.take, words: [...heard] }, app.rules);
          publish({
            ...partial,
            words: partial.words.concat(mouths.filter((w) => w.start >= event.seconds)),
          });
          void loadLetters(batch.words.map((w) => w.text).join(" "), {
            language: event.language,
            signal,
          }).catch(() => {});
        }
      }
      refresh();
    },
  });
  const people =
    source.hasVideo &&
    (!app.people ||
      app.people.timeAt(app.people.frames - 1) + 1.5 / app.people.fps < source.duration)
      ? findPeople(source, {
          signal,
          onPeople(p) {
            if (signal.aborted) return;
            app.people = p;
            app.reached = seconds();
          },
          onProgress(f) {
            progress = f;
            if (wait.stage === "people") {
              wait.p = f;
              refresh();
            }
          },
        })
      : Promise.resolve(app.people);
  people.catch(() => {});
  try {
    const take = await words;
    signal.throwIfAborted();
    await loadLetters(take.words.map((w) => w.text.toUpperCase()).join(" "), {
      language: app.languageCode,
      signal,
    });
    signal.throwIfAborted();
    if (take.words.length || !again) publish(take);
    if (source.hasVideo && progress < 1 && (!app.people || progress > 0)) {
      wait.stage = "people";
      wait.p = progress;
      if (app.ui === "wait") render();
    }
    const found = await people;
    signal.throwIfAborted();
    if (again) app.dirty = true;
    if (!shapes(source).length) {
      finish("unsaveable", null);
      return;
    }
    if (!take.words.length && recorded) {
      finish("silent", null);
      return;
    }
    const note = !take.words.length
      ? "No words came through. Try another language or listen harder."
      : source.hasVideo && !found?.frames
        ? "Could not find people. Check your connection and listen again."
        : again
          ? "It listened again."
          : recorded
            ? "This is how you said it."
            : "Here it is. Fix a word, or pull it.";
    finish("ready", note);
  } catch {
    if (signal.aborted) return;
    app.operation.abort();
    app.original = { ...app.original, words: app.original.words.filter((w) => w.id >= 0) };
    app.take = reapply(app.original);
    finish("model", null);
  }
}

let loading: Promise<void> | null = null;
export function demo() {
  loading ??= loadDemo().catch(() => {
    loading = null;
    if (!demoDownload.signal.aborted && app.ui === "arrival") {
      app.said = "Could not load the film. Check your connection and try again.";
      render();
    }
  });
  return loading;
}
async function loadDemo() {
  const signal = demoDownload.signal;
  const response = await fetch("./demo/scene.mp4", { signal });
  if (!response.ok) throw new Error("Could not load the film.");
  const blob = await response.blob();
  const file = new File([blob], "barbara.mp4", { type: "video/mp4" });
  player.join(file);
  const source = await openSource(file);
  if (signal.aborted) return;
  app.source = source;
  app.shape = firstShape(source) ?? app.shape;
  if (app.ui === "ready") fit();
}
export async function editDemo() {
  if (app.ui !== "arrival") return;
  if (!app.source) {
    app.said = "Opening this film…";
    render();
    await demo();
    if (!app.source || app.ui !== "arrival" || demoDownload.signal.aborted) return;
  }
  if (app.source && !app.source.canEncode) {
    show("unsaveable");
    return;
  }
  show("ready");
}
