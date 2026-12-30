import { applyCorrections, listCorrections } from "../engine/corrections.ts";
import { listen } from "../engine/listen.ts";
import { findPeople } from "../engine/people.ts";
import { openSource, type Source, shapes } from "../engine/source.ts";
import { measure, SAMPLE_RATE } from "../engine/voice.ts";
import type { Take, Word } from "../score.ts";
import { loadLetters } from "../type/fonts.ts";
import { type Decoded, decode } from "./decode.ts";
import { keepFix, reapply } from "./fix.ts";
import { fit, render, show } from "./layout.ts";
import { player } from "./player.ts";
import { reel } from "./reel.ts";
import { app, begin, type Film, newFilm, prepare, seconds, type UI, type Wait } from "./state.ts";

let probe: AbortController | undefined;
let retry: (() => Promise<void>) | undefined;
let pending: UI | null = null;
function finish(ui: UI, said: string | null) {
  const { film } = app;
  const prior = film.previous?.film;
  if (prior?.base === "arrival" && !prior.dirty && !prior.undo.length)
    film.previous = prior.previous;
  app.current = film;
  app.wait = null;
  if (ui !== "model") retry = undefined;
  if (app.ui === "fix") {
    pending = ui;
    app.said = said;
    return;
  }
  show(ui, said);
}
export function resume() {
  const ui = pending ?? (app.wait ? "wait" : app.film.base);
  pending = null;
  show(ui, app.said);
}
export function stop() {
  app.operation.abort();
  probe?.abort();
  const { wait, film } = app;
  if (wait?.draft && !film.take.words.length) {
    restoreFilm();
    if (app.film.base === "arrival") player.play();
    finish(app.film.base, "Stopped. The words are as they were.");
    return;
  }
  finish(
    "ready",
    wait?.again ? "Stopped. The words are as they were." : "Stopped. The words so far are here.",
  );
}
// A voice without a film has no shape of its own, so it takes the shape of the screen.
function firstShape(source: Source) {
  const name = app.phone ? "tall" : source.hasVideo ? "film" : "wide";
  return shapes(source).find((s) => s.name === name) ?? shapes(source)[0];
}
export function restoreFilm() {
  const previous = app.film.previous;
  if (!previous) return;
  app.current = previous.film;
  app.wait = null;
  app.reached = -1;
  if (previous.film.source) player.open(previous.film.source.file);
  else player.demo();
  player.pause();
  player.seek(previous.time);
}

export async function openFile(file: File, recording: boolean) {
  if (!file || app.ui === "saving" || app.talk || app.fix) return;
  probe?.abort();
  probe = new AbortController();
  const { signal } = probe;
  const operation = app.operation;
  const stale = () => signal.aborted || operation !== app.operation || app.fix;
  const source = await openSource(file).catch(() => null);
  if (stale()) return;
  if (!source?.canDecode || !source.hasAudio) {
    if (app.wait) {
      app.said = source?.canDecode
        ? "No sound in this video."
        : "Cannot read this file. Still listening.";
      render();
    } else show(!source?.canDecode ? "unreadable" : recording ? "silent" : "mute");
    return;
  }
  const warning = source.canEncode ? null : "This browser cannot save video.";
  if (source.duration >= 1800 && !app.wait) {
    retry = () => startFile(source, recording);
    show("long", warning);
    return;
  }
  // A second file has to pass the full decoder before it can interrupt a live listen.
  let decoded: Decoded | undefined;
  if (app.wait) {
    if (warning) {
      app.said = warning;
      render();
    }
    decoded = await decode(source, signal).catch(() => undefined);
    if (stale()) return;
    if (!decoded?.mouths.length) {
      app.said = decoded ? "No sound in this video." : "Cannot read this file. Still listening.";
      render();
      return;
    }
  }
  return startFile(source, recording, decoded);
}
function startFile(source: Source, recording: boolean, decoded?: Decoded) {
  if (app.wait) stop();
  const shape = firstShape(source) ?? { name: "film", width: source.width, height: source.height };
  const next = newFilm(source, shape, recording);
  next.previous = { film: app.current, time: player.t };
  app.job.file = null;
  app.reached = -1;
  player.open(source.file);
  retry = () => startFile(source, recording);
  return transcribe(false, undefined, { film: next, recording, decoded });
}
export function retryListen() {
  return retry?.();
}
function listenAgain(harder: boolean, language: string | undefined) {
  return () => transcribe(harder, language);
}
function rememberTake(film: Film) {
  const { original, languageCode, edits } = film;
  const known = new Set(listCorrections().map((r) => r.heard));
  film.edits = edits.filter((edit) => !edit.rule || known.has(edit.rule));
  film.undo.push(() => {
    film.languageCode = languageCode;
    film.edits = edits;
    film.original = original;
    film.take = reapply(original);
  });
}
type Opening = { film: Film; recording: boolean; decoded?: Decoded };
export async function transcribe(harder: boolean, language: string | undefined, opening?: Opening) {
  const film = opening?.film ?? app.current;
  const { source } = film;
  if (!source) return;
  const again = !opening;
  if (again) retry = listenAgain(harder, language);
  const rules = listCorrections();
  const signal = begin();
  const wait: Wait = {
    stage: "fetch",
    mouths: [],
    p: 0,
    total: harder ? 215e6 : 90e6,
    again,
    draft: opening?.film,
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
    film.original = take;
    film.take = reapply(take);
    prepare();
    keepFix();
    reel();
  }
  let decoded: Decoded;
  try {
    decoded = opening?.decoded ?? (await decode(source, signal));
    signal.throwIfAborted();
  } catch (error) {
    if (signal.aborted) return;
    if (opening) restoreFilm();
    const missing = error instanceof DOMException && error.name === "NetworkError";
    finish(missing ? "model" : "unreadable", null);
    return;
  }
  if (opening) {
    if (!decoded.mouths.length) {
      restoreFilm();
      finish(opening.recording ? "silent" : "mute", null);
      return;
    }
    wait.mouths = decoded.mouths;
    publish({ ...film.take, envelope: decoded.envelope });
  }
  const { audio } = decoded;
  let detected = film.languageCode;
  const heard: Word[] = [];
  const words = listen(audio, {
    corrections: rules,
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
        if (event.language) {
          detected = event.language;
          if (!again) film.languageCode = detected;
        }
        if (!again && event.words.length) {
          const start = event.words[0].start,
            end = event.words[event.words.length - 1].end;
          const batch = measure(
            audio.subarray(Math.floor(start * SAMPLE_RATE), Math.ceil(end * SAMPLE_RATE)),
            event.words.map((w) => ({ ...w, start: w.start - start, end: w.end - start })),
          );
          for (const w of batch.words)
            heard.push({ ...w, id: heard.length, start: w.start + start, end: w.end + start });
          wait.mouths = wait.mouths.filter((w) => w.start >= event.seconds);
          publish(applyCorrections({ ...film.take, words: [...heard] }, rules));
          void loadLetters(batch.words.map((w) => w.text).join(" "), {
            language: event.language,
            signal,
          }).catch(() => {});
        }
      }
      refresh();
    },
  });
  const complete =
    film.people?.frames && film.people.timeAt(film.people.frames) + 0.000001 >= source.videoEnd;
  const people =
    source.hasVideo && !complete
      ? findPeople(source, {
          signal,
          onPeople(p) {
            if (signal.aborted) return;
            film.people = p;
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
      : Promise.resolve(film.people);
  people.catch(() => {});
  try {
    const take = await words;
    signal.throwIfAborted();
    await loadLetters(take.words.map((w) => w.text.toUpperCase()).join(" "), {
      language: detected,
      signal,
    });
    signal.throwIfAborted();
    if (!take.words.length && opening?.recording) {
      app.operation.abort();
      restoreFilm();
      finish("silent", null);
      return;
    }
    if (!again) {
      wait.mouths = [];
      publish(take);
    }
    if (source.hasVideo && !complete && progress < 1) {
      wait.stage = "people";
      wait.p = progress;
      if (app.ui === "wait") render();
    }
    const found = await people;
    signal.throwIfAborted();
    if (again && take.words.length) {
      rememberTake(film);
      film.languageCode = detected;
      film.dirty = true;
      publish(take);
    }
    const note = !take.words.length
      ? "No words came through. Try another language or listen harder."
      : source.hasVideo && !found?.frames
        ? "Could not find people. Check your connection and listen again."
        : again
          ? "It listened again."
          : opening?.recording
            ? "This is how you said it."
            : "Here it is. Fix a word, or pull it.";
    finish("ready", note);
  } catch {
    if (signal.aborted) return;
    app.operation.abort();
    if (opening && !film.take.words.length) restoreFilm();
    else retry = listenAgain(harder, language);
    finish("model", null);
  }
}

let loading: Promise<void> | null = null;
export function demo() {
  loading ??= loadDemo().catch(() => {
    loading = null;
    if (app.ui === "arrival") {
      app.said = "Could not load the film. Check your connection and try again.";
      render();
    }
  });
  return loading;
}
async function loadDemo() {
  const { film } = app;
  const response = await fetch("./demo/scene.mp4");
  if (!response.ok) throw new Error("Could not load the film.");
  const blob = await response.blob();
  const file = new File([blob], "barbara.mp4", { type: "video/mp4" });
  if (film === app.film) player.join(file);
  const source = await openSource(file);
  film.source = source;
  film.shape = firstShape(source) ?? film.shape;
  if (film === app.film) {
    player.join(file);
    if (app.ui === "ready") fit();
  }
}
export async function editDemo() {
  if (app.ui !== "arrival") return;
  if (!app.film.source) {
    app.said = "Opening this film…";
    render();
    await demo();
    if (!app.film.source || app.ui !== "arrival") return;
  }
  show("ready", app.film.source.canEncode ? null : "This browser cannot save video.");
}
