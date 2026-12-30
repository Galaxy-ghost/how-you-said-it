import { startMic } from "../engine/mic.ts";
import { show } from "./layout.ts";
import { openFile } from "./open.ts";
import { player } from "./player.ts";
import { reel } from "./reel.ts";
import { loudness } from "./sounds.ts";
import { app, begin, el, type Level, seconds } from "./state.ts";

let holding: AbortSignal | null = null;
export const canTalk = () =>
  ["arrival", "ready", "asking", "denied", "short", "silent", "mute"].includes(app.ui);
export async function startTalk() {
  if (holding || !canTalk()) return;
  player.pause();
  const signal = begin();
  holding = signal;
  const camera = app.camera,
    samples: Level[] = [];
  const slow = setTimeout(() => {
    if (holding === signal) show("asking");
  }, 260);
  let from = seconds();
  try {
    const mic = await startMic({
      camera,
      signal,
      onLevel(level, hz) {
        if (app.talk?.samples !== samples) return;
        samples.push({ v: loudness(level), t: seconds() - from, hz });
        if (samples.length % 3 === 0) reel();
      },
    });
    const preview = el("video", { srcObject: mic.stream, muted: true, playsInline: true });
    if (camera) await preview.play();
    if (signal.aborted) return;
    from = seconds();
    app.talk = { mic, camera, preview, from, samples };
    show("talk");
  } catch {
    if (signal.aborted) return;
    holding = null;
    app.operation.abort();
    show("denied");
  } finally {
    clearTimeout(slow);
  }
}
export async function stopTalk() {
  if (!holding) return;
  const signal = holding;
  holding = null;
  const talk = app.talk;
  if (!talk) {
    if (!signal.aborted) {
      app.operation.abort();
      show(app.ui === "asking" ? app.film.base : "short");
    }
    return;
  }
  app.talk = null;
  talk.preview.srcObject = null;
  if (seconds() - talk.from < 0.45) {
    talk.mic.cancel();
    show("short");
    return;
  }
  try {
    const file = await talk.mic.stop();
    if (!signal.aborted) await openFile(file, true);
  } catch {
    if (!signal.aborted) show("short");
  }
}
