import { app, seconds, video } from "./state.ts";

let start = 0;
let from: number | null = null;
let joining = false;
export const player = {
  get t() {
    return joining
      ? (start + (from === null ? 0 : seconds() - from)) % app.film.take.duration
      : video.currentTime;
  },
  get playing() {
    return joining ? from !== null : !video.paused;
  },
  play() {
    if (joining) {
      from ??= seconds();
      return;
    }
    video.play().catch(() => {});
  },
  pause() {
    if (joining) {
      start = this.t;
      from = null;
    }
    video.pause();
  },
  seek(t: number) {
    if (joining) {
      start = t;
      if (from !== null) from = seconds();
    } else video.currentTime = Math.max(0, t);
  },
  demo() {
    if (video.src.startsWith("blob:")) {
      URL.revokeObjectURL(video.src);
      video.removeAttribute("src");
      video.load();
    }
    const at = new URL(location.href).searchParams.get("at");
    start = at === null ? 13.36 : Number(at) || 0;
    from = at === null ? seconds() : null;
    joining = true;
    video.onloadedmetadata = () => {
      video.currentTime = this.t;
    };
    video.onseeked = () => {
      if (!joining) return;
      video.onseeked = null;
      video.onloadedmetadata = null;
      joining = false;
      if (from !== null) this.play();
    };
  },
  join(file: File) {
    if (joining && !video.src) video.src = URL.createObjectURL(file);
  },
  open(file: File) {
    joining = false;
    video.onloadedmetadata = video.onseeked = null;
    if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src);
    video.src = URL.createObjectURL(file);
    this.play();
  },
};
