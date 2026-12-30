import { forgetCorrection, listCorrections } from "../engine/corrections.ts";
import { closeFix, fix, spell } from "./fix.ts";
import { fit, render, show } from "./layout.ts";
import { editDemo, retryListen, stop, transcribe } from "./open.ts";
import { player } from "./player.ts";
import { save, share, stopSaving } from "./save.ts";
import { app, codes, fileInput, languages, video } from "./state.ts";

function names() {
  app.names = listCorrections();
  show("names");
}
export function toggle() {
  if (player.playing) player.pause();
  else player.play();
  render();
}
export const actions = {
  demo: editDemo,
  pick: () => fileInput.click(),
  toggle,
  sound() {
    app.sound = !app.sound;
    video.muted = !app.sound;
    if (app.sound && app.ui === "arrival") {
      const line = app.pic.lines.findLast((l) => l.start <= player.t) ?? app.pic.lines[0];
      if (line) player.seek(Math.max(0, line.start - 0.15));
      player.play();
    }
    render();
  },
  back() {
    app.job.file = null;
    show(app.base);
    player.play();
  },
  again: () => show("again"),
  names,
  camera() {
    app.camera = !app.camera;
    render();
  },
  more() {
    app.more = true;
    fit();
  },
  less() {
    app.more = false;
    fit();
  },
  shape(id: string) {
    const shape = app.source?.sizes.find((s) => s.name === id);
    if (!shape || shape === app.shape) return;
    const before = app.shape;
    app.undo.push(() => {
      app.shape = before;
    });
    app.shape = shape;
    app.dirty = true;
    fit();
  },
  save: () => save("saved"),
  saveSound: () => save("sound"),
  saveWords: () => save("words"),
  saveSubtitles: () => save("subtitles"),
  stop,
  stopSaving,
  share,
  retrySave: () => save(app.job.kind),
  fixAll: () => fix(true),
  fixOne: () => fix(false),
  fixStop: closeFix,
  fixOnly: spell,
  forget(heard: string) {
    try {
      forgetCorrection(heard);
      names();
    } catch {
      show("names", "This browser could not forget that name.");
    }
  },
  harder: () => transcribe(true, app.languageCode, true),
  language: (language: string) => transcribe(false, codes[languages.indexOf(language)], true),
  retry: retryListen,
  continue: () => transcribe(false, undefined, false),
};
