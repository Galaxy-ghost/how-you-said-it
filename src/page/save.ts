import { saveSound, saveSubtitles, saveVideo } from "../engine/save.ts";
import { loadLetters } from "../type/fonts.ts";
import { poster } from "../type/land.ts";
import { posterRows, rgb } from "../type/lines.ts";
import { picture } from "../type/picture.ts";
import { render, show } from "./layout.ts";
import { player } from "./player.ts";
import { app, begin, type Output, seconds, settings } from "./state.ts";

function fileSize(bytes: number) {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1e6) return `${Math.round(bytes / 1000)} KB`;
  return `${Math.round(bytes / 1e6)} MB`;
}
export function stopSaving() {
  app.operation.abort();
  show("ready", "Stopped. Nothing was saved.");
}
export async function share() {
  if (!app.job.file) return;
  try {
    await navigator.share({ files: [app.job.file] });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      app.said = "Could not share this file. It is still in your downloads.";
      render();
    }
  }
}
function bars() {
  const { take } = app.film;
  const { pic } = app,
    n = pic.aspect < 0.8 ? 72 : 144,
    size = take.envelope.length / n;
  const peak = take.envelope.reduce((m, v) => Math.max(m, v), 0.01);
  return Array.from({ length: n }, (_, i) => {
    const t = ((i + 0.5) / n) * take.duration,
      index = take.words.findIndex((w) => t >= w.start && t < w.end);
    const v = take.envelope
      .subarray(i * size, (i + 1) * size + 1)
      .reduce((m, v) => Math.max(m, v), 0);
    return { v: (v / peak) ** 1.6, ink: index < 0 ? rgb("#8d857a") : pic.ink(index) };
  });
}
export function preview(p: number) {
  const count = Math.min(200, app.film.take.words.length);
  return { set: poster(app.job.rows, (i) => app.pic.ink(i), p, count), whole: true };
}
async function write(kind: Output, signal: AbortSignal, onProgress: (p: number) => void) {
  const { source, take, shape, people } = app.film;
  if (!source) throw new Error("No file");
  if (kind === "sound") {
    app.job.bars = bars();
    return saveSound(source, { signal, onProgress });
  }
  if (kind === "subtitles") {
    const file = saveSubtitles(take);
    app.lines = (await file.text())
      .trim()
      .split(/\r?\n\r?\n/)
      .map((cue) => {
        const [, time, text] = cue.split(/\r?\n/);
        const [h, m, s] = time.split(" ")[0].replace(",", ".").split(":").map(Number);
        return [h * 3600 + m * 60 + s, text];
      });
    return file;
  }
  await loadLetters(take.words.map((w) => w.text.toUpperCase()).join(" "), {
    signal,
    language: app.film.languageCode,
  });
  signal.throwIfAborted();
  const canvas = document.createElement("canvas"),
    painter = picture(canvas, { ...settings(), reach: 1 });
  try {
    if (kind === "saved")
      return await saveVideo(source, take, painter, { size: shape, signal, onProgress, people });
    painter.resize(shape.width, shape.height);
    painter.draw(0, null, take, null, { rows: preview(1) });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!blob) throw new Error("Could not draw all the words");
    return new File([blob], `${source.file.name.replace(/\.[^.]+$/, "")}, every word.png`, {
      type: "image/png",
    });
  } finally {
    painter.destroy();
  }
}
function saveIssue(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const specific = saveIssue(error.cause);
  if (specific) return specific;
  const { name, message } = error;
  if (name === "QuotaExceededError" || /quota|disk full|out of space/i.test(message))
    return "There is not enough space. Free some space and try again.";
  if (/context lost/i.test(message))
    return "The browser lost the picture. Close other tabs and try again.";
  if (/^Could not draw [0-9]+ × [0-9]+\./.test(message)) return message;
  if (/graphics memory/i.test(message))
    return "There is not enough memory to draw the picture. Close other tabs or choose a smaller shape.";
  if (/graphics|could not draw/i.test(message))
    return "This browser cannot draw a picture that large. Choose a smaller shape or close other tabs.";
  if (/WebGL/i.test(message))
    return "The browser could not draw the picture. Close other tabs and try again.";
  if (/sound track|AudioEncoder|AAC/i.test(message))
    return "This browser cannot save the sound. Try another browser.";
  if (/encod|H\.264/i.test(message))
    return "This browser cannot make the video. Try a smaller shape or another browser.";
  if (/memory|allocation/i.test(message))
    return "There is not enough memory. Close other tabs and try again.";
  return null;
}
export async function save(kind: Output) {
  if (app.wait) return;
  if (!app.film.source || (kind === "saved" && !app.film.source.canEncode)) {
    show("unsaveable");
    return;
  }
  player.pause();
  const signal = begin(),
    { width, height } = app.film.shape;
  const start = seconds();
  let last = 0;
  Object.assign(app.job, {
    kind,
    p: 0,
    size: `${width} by ${height}`,
    left: "",
    file: null,
    rows: posterRows(app.film.take.words.slice(0, 200), width / height),
  });
  show("saving");
  try {
    const file = await write(kind, signal, (p) => {
      if (signal.aborted) return;
      app.job.p = p;
      const now = seconds();
      if (now - last < 0.12) return;
      last = now;
      const left = Math.ceil(((now - start) * (1 - p)) / p);
      app.job.left = p > 0.97 ? "Nearly there." : p > 0.015 ? `About ${left} seconds left.` : "";
      render();
    });
    signal.throwIfAborted();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    Object.assign(app.job, {
      file,
      name: file.name,
      p: 1,
      bytes: fileSize(file.size),
    });
    if (kind === "saved") app.film.dirty = false;
    show(kind);
  } catch (error) {
    if (signal.aborted) return;
    const issue = saveIssue(error);
    if (!issue) console.error(error);
    show("saveError", issue);
  }
}
