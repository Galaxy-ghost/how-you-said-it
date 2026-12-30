import { css } from "../type/lines.ts";
import { syllables } from "./sounds.ts";
import { $, app, clamp, slider } from "./state.ts";
export const reelLong = () =>
  app.talk ? Math.max(8, app.talk.samples.at(-1)?.t ?? 0) : app.film.take.duration;

export function reel() {
  const canvas = $("reel").querySelector("canvas"),
    dpr = devicePixelRatio,
    W = Math.round($("reel").clientWidth * dpr),
    H = Math.round($("reel").clientHeight * dpr);
  if (!W || !canvas) return;
  Object.assign(canvas, { width: W, height: H });
  const g = canvas.getContext("2d"),
    long = reelLong(),
    { talk } = app;
  if (!g) return;
  const levels = talk ? talk.samples.map((s) => s.v ** 2) : app.film.take.envelope,
    n = talk ? (levels.length * long) / Math.max(0.1, talk.samples.at(-1)?.t ?? 0) : levels.length;
  const said = talk
    ? syllables(talk.samples).map((s) => ({ ...s, force: s.peak, push: 0 }))
    : app.film.take.words;
  g.fillStyle = "#1d1a18";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#5d564e";
  for (let x = 0; x < W; x += 3 * dpr) {
    let v = 0;
    for (let i = Math.floor((x / W) * n); i < Math.min(levels.length, ((x + 3 * dpr) / W) * n); i++)
      v = Math.max(v, levels[i]);
    g.fillRect(x, H - v ** 2 * H * 0.9, 2 * dpr, H);
  }
  said.forEach((w, i) => {
    if ("id" in w && w.id < 0) return;
    const h = H * (0.16 + 0.84 * clamp(w.force + w.push) ** 1.4),
      x = (w.start / long) * W;
    g.fillStyle = "#1d1a18";
    g.fillRect(x, 0, ((w.end - w.start) / long) * W, H);
    g.fillStyle = css("ink" in w ? w.ink : app.pic.ink(i));
    g.fillRect(x, H - h, Math.max(2, ((w.end - w.start) / long) * W - 2 * dpr), h);
  });
  slider.max = String(long);
}
