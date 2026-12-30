import { pieces } from "../type/fonts.ts";
import { mouths, places, type View } from "../type/land.ts";
import { spelled } from "../type/lines.ts";
import { cursor } from "./controls.ts";
import { spelling, tags, tagWidth } from "./fix.ts";
import { drawLabels, inSight } from "./layout.ts";
import { player } from "./player.ts";
import { reelLong } from "./reel.ts";
import { preview } from "./save.ts";
import { syllables } from "./sounds.ts";
import { $, app, calm, canvas, clamp, seconds, settings, slider, video } from "./state.ts";

function bars(age: number): View {
  const { width: W, height: H } = canvas,
    n = app.job.bars.length,
    step = W / n;
  const cells = app.job.bars.flatMap((b, i) => {
    const grown = clamp(((age / 1.3) * n - i) / 6),
      h = Math.max(4, b.v * H * 0.96 * (1 - (1 - grown) ** 3));
    return grown > 0
      ? [
          {
            x: (i + 0.09) * step,
            w: step * 0.82,
            y: (H - h) / 2,
            h,
            ink: b.ink,
            index: -1,
            text: "",
            weight: 0,
          },
        ]
      : [];
  });
  return { cells, rows: [{ y0: 0, y1: H + 1, behind: false, flood: Math.min(1, age / 0.35) }] };
}
function draw(t: number, frame: HTMLVideoElement | null) {
  const { pic, ui, talk, fix, job, film, wait } = app;
  const { people } = film;
  const take = wait?.preview ?? film.take;
  const age = calm.matches ? 9 : seconds() - app.since;
  const filmOn = Number(video.readyState >= 2 && !!video.videoWidth);
  pic.configure(settings());
  if (talk) {
    const set = mouths(
      syllables(talk.samples.slice(-600)),
      seconds() - talk.from,
      talk.samples.at(-1)?.v ?? 0,
      pic.aspect < 0.8 ? 3 : 6,
      talk.camera ? 0.42 : 1,
    );
    return pic.draw(t, talk.camera ? talk.preview : null, take, null, {
      mirror: true,
      rows: { set, limit: talk.camera ? 0.42 : 1 },
    });
  }
  // Between letting go and the first look at the recording, the last open mouth stays.
  if (ui === "talk") return app.view;
  if (fix) {
    const input = spelling();
    const caret =
      input && document.activeElement === input
        ? {
            at: pieces(spelled(fix.typed.slice(0, input.selectionEnd ?? 99))).length,
            on: seconds() % 1 < 0.6,
          }
        : null;
    const left = (tagWidth() * canvas.width) / canvas.clientWidth,
      seen = inSight();
    const most =
      ((((/[^\p{Script=Latin}\p{Script=Common}]/u.test(fix.typed) ? 2.4 : 5) *
        (canvas.width - left)) /
        Math.max(1, ...fix.list.map((p) => p.letters.length))) *
        fix.list.length) /
      canvas.height;
    const spare = Math.max(0, seen - most) / 2;
    return pic.draw(t, null, take, people, {
      rows: {
        set: places(fix.list, age, caret),
        whole: true,
        top: spare,
        bottom: seen - spare,
        left,
      },
    });
  }
  if (["saving", "saved", "words"].includes(ui))
    return pic.draw(t, frame, take, people, {
      filmOn,
      rows: preview(ui === "words" ? Math.min(1, age / 0.7) : job.p),
    });
  if (!$("told").hidden)
    return pic.draw(t, frame, take, people, {
      rows: { set: [] },
      filmOn: $("told").classList.contains("whole") ? 0 : filmOn,
    });
  if (ui === "sound")
    return pic.draw(t, frame, take, people, {
      view: bars(age),
      filmOn: Math.max(0, 1 - age / 0.35) * filmOn,
    });
  return pic.draw(t, frame, take, people, { filmOn, hover: app.hover });
}
let fresh = true,
  frameTime: number | undefined;
function onFrame(_now: number, metadata: VideoFrameCallbackMetadata) {
  frameTime = metadata.mediaTime;
  fresh = true;
  video.requestVideoFrameCallback(onFrame);
}
export function start() {
  if (typeof video.requestVideoFrameCallback === "function")
    video.requestVideoFrameCallback(onFrame);
  video.addEventListener("emptied", () => {
    frameTime = undefined;
  });
  for (const event of ["seeked", "loadeddata"])
    video.addEventListener(event, () => {
      fresh = true;
    });
  loop();
}
function loop() {
  if (app.pic.stage.gl.isContextLost()) {
    fresh = true;
    requestAnimationFrame(loop);
    return;
  }
  const t = player.t;
  const frame =
    video.readyState >= 2 && video.videoWidth && (fresh || !video.requestVideoFrameCallback)
      ? video
      : null;
  if (frame && !app.fix && !app.talk) fresh = false;
  video.muted = !app.sound || !["arrival", "ready", "wait"].includes(app.ui);
  try {
    app.view = draw(video.videoWidth && frameTime !== undefined ? frameTime : t, frame);
  } catch (error) {
    if (!app.pic.stage.gl.isContextLost()) throw error;
    fresh = true;
  }
  if (app.fix) tags();
  const pos = (app.talk ? (app.talk.samples.at(-1)?.t ?? 0) : t) / reelLong();
  const marker = $("reel").querySelector("i");
  if (marker) marker.style.transform = `translateX(${clamp(pos) * ($("reel").clientWidth - 5)}px)`;
  if (document.activeElement !== slider) slider.value = String(t);
  drawLabels();
  cursor();
  requestAnimationFrame(loop);
}
