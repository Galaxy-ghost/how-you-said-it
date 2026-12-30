import { spelled } from "../type/lines.ts";
import { actions, toggle } from "./actions.ts";
import { openFix, reapply } from "./fix.ts";
import { drawEdge, fit, render, show } from "./layout.ts";
import { openFile, restoreFilm } from "./open.ts";
import { player } from "./player.ts";
import { reel } from "./reel.ts";
import {
  $,
  app,
  canvas,
  clamp,
  clock,
  type Edit,
  fileInput,
  prepare,
  settings,
  slider,
  unsaved,
} from "./state.ts";
import { startTalk, stopTalk } from "./talk.ts";

let walking = -1;
function rects() {
  const out = new Map<number, { x0: number; y0: number; x1: number; y1: number }>(),
    k = canvas.clientWidth / canvas.width;
  for (const c of app.view.cells) {
    if (c.index < 0 || !c.text) continue;
    const r = out.get(c.index);
    if (r) {
      r.x0 = Math.min(r.x0, c.x * k);
      r.x1 = Math.max(r.x1, (c.x + c.w) * k);
    } else out.set(c.index, { x0: c.x * k, x1: (c.x + c.w) * k, y0: c.y * k, y1: (c.y + c.h) * k });
  }
  return out;
}
function wordAt(e: PointerEvent) {
  const box = canvas.getBoundingClientRect(),
    x = e.clientX - box.left,
    y = e.clientY - box.top;
  for (const [i, r] of rects())
    if (
      x >= r.x0 - 4 &&
      x <= r.x1 + 4 &&
      y >= r.y0 - 4 &&
      y <= r.y1 + 4 &&
      app.film.take.words[i]?.id >= 0
    )
      return i;
  return -1;
}
export function walk(index: number) {
  const word = app.film.take.words[index];
  if (!word || word.id < 0) return;
  walking = index;
  if (!rects().has(index)) player.seek(word.start + (word.end - word.start) * 0.7);
  $("cursor").setAttribute(
    "aria-label",
    `${word.text} Word ${index + 1} of ${app.film.take.words.length}, at ${clock(word.start)}. Loudness ${Math.round(clamp(word.force + word.push) * 100)} of 100.`,
  );
}
export function cursor() {
  if (walking < 0) return;
  const r = rects().get(walking);
  $("cursor").style.cssText = r
    ? `left:${r.x0}px;top:${r.y0}px;width:${r.x1 - r.x0}px;height:${r.y1 - r.y0}px`
    : "left:0;top:0;width:1px;height:1px";
}
function remember(index: number) {
  const w = app.film.take.words[index],
    push = w.push;
  const words = app.film.take.words.slice();
  words[index] = { ...w };
  app.film.take = { ...app.film.take, words };
  prepare();
  const edit: Edit = { start: w.start, heard: w.heard, change: { push } };
  app.film.edits.push(edit);
  app.film.undo.push(() => {
    app.film.edits.pop();
    app.film.take = reapply(app.film.original);
  });
}
function pushTo(index: number, push: number) {
  const w = app.film.take.words[index];
  w.push = clamp(push, -1, 1);
  app.pic.touch(index);
  const last = app.film.edits.at(-1);
  if (last && "push" in last.change) last.change.push = w.push;
  app.film.dirty = true;
  const name = spelled(w.text);
  app.said =
    Math.abs(w.push) < 0.04
      ? `${name} is as loud as it was said.`
      : `${name} is ${w.push > 0 ? "louder" : "quieter"} now.`;
  render();
  reel();
}
function heightOf(index: number) {
  return app.pic.view(player.t).cells.find((c) => c.index === index)?.h ?? 0;
}
function follow(index: number, height: number) {
  const word = app.film.take.words[index];
  let lo = -1,
    hi = 1;
  for (let i = 0; i < 9; i++) {
    word.push = (lo + hi) / 2;
    app.pic.touch(index);
    if (heightOf(index) < height) lo = word.push;
    else hi = word.push;
  }
  pushTo(index, word.push);
}
function undo() {
  if (!["arrival", "ready"].includes(app.ui)) return;
  app.said = null;
  const revert = app.film.undo.pop();
  if (revert) {
    app.film.dirty = true;
    revert();
    fit();
  } else if (app.film.previous) {
    restoreFilm();
    show(app.film.base);
  }
  if (walking >= 0) walk(Math.min(walking, app.film.take.words.length - 1));
}
function edge() {
  const edge = $("edge"),
    tab = edge.querySelector("span");
  if (!tab) return;
  function set(limit: number, held: boolean) {
    app.film.limit = limit > 0.96 ? 1 : clamp(limit, 0.2, 1);
    edge.classList.toggle("held", held);
    app.pic.configure(settings());
    drawEdge();
  }
  function keep(before: number) {
    set(app.film.limit, false);
    if (app.film.limit === before) return;
    app.film.undo.push(() => set(before, false));
    app.film.dirty = true;
    app.said =
      app.film.limit === 1
        ? "The voice may take the whole picture."
        : `The voice takes ${Math.round(app.film.limit * 100)}% of the picture at most.`;
    render();
  }
  let from: { y: number; limit: number; was: boolean } | null = null;
  tab.onpointerdown = (e) => {
    tab.setPointerCapture(e.pointerId);
    from = { y: e.clientY, limit: app.film.limit, was: player.playing };
    player.pause();
    if (!app.view.cells.length && app.film.take.words.length)
      player.seek(app.film.take.words.reduce((a, w) => (w.force > a.force ? w : a)).end - 0.05);
    set(app.film.limit, true);
  };
  tab.onpointermove = (e) => {
    if (from)
      set(
        from.limit -
          (e.clientY - from.y) / (canvas.clientHeight * (app.pic.land.y1 - app.pic.land.y0)),
        true,
      );
  };
  tab.onpointerup = tab.onpointercancel = () => {
    if (!from) return;
    const { was, limit } = from;
    from = null;
    if (was) player.play();
    keep(limit);
  };
  edge.onkeydown = (e) => {
    const step = (
      {
        ArrowUp: 0.05,
        ArrowDown: -0.05,
        ArrowRight: 0.05,
        ArrowLeft: -0.05,
        Home: 1,
        End: -1,
      } as Record<string, number>
    )[e.key];
    if (!step) return;
    e.preventDefault();
    const limit = app.film.limit;
    set(limit + step, false);
    keep(limit);
  };
}
function pointer() {
  let grab: { index: number; y: number; was: boolean; moved: boolean; height: number } | null =
    null;
  const active = () => ["arrival", "ready", "wait"].includes(app.ui);
  canvas.onpointerdown = (e) => {
    if (!active() || e.button) return;
    const index = wordAt(e);
    canvas.setPointerCapture(e.pointerId);
    grab = {
      index,
      y: e.clientY,
      was: player.playing,
      moved: false,
      height: index < 0 ? 0 : heightOf(index),
    };
    if (index >= 0) {
      app.hover = index;
      player.pause();
    }
  };
  canvas.onpointermove = (e) => {
    if (!grab) {
      app.hover = active() && e.pointerType === "mouse" ? wordAt(e) : -1;
      $("pic").classList.toggle("word", app.hover >= 0);
      return;
    }
    const dy = grab.y - e.clientY;
    if (grab.index < 0 || (!grab.moved && Math.abs(dy) < 5)) return;
    if (!grab.moved) {
      grab.moved = true;
      remember(grab.index);
    }
    follow(grab.index, grab.height + (dy * canvas.width) / canvas.clientWidth);
  };
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    const g = grab;
    grab = null;
    app.hover = -1;
    if (!g) return;
    if (e.type === "pointerup") {
      if (g.index < 0) return toggle();
      if (!g.moved) return openFix(g.index, g.was);
      if (Math.abs(app.film.take.words[g.index].push) < 0.04) pushTo(g.index, 0);
    }
    if (g.was) player.play();
    render();
  };
  canvas.onpointerleave = () => {
    if (!grab) app.hover = -1;
  };
}
export function controls() {
  edge();
  pointer();
  $("undo").onclick = undo;
  const button = $("cursor");
  button.onfocus = () => {
    player.pause();
    walk([...rects().keys()].at(-1) ?? app.film.take.words.findIndex((w) => w.end > player.t));
    render();
  };
  button.onblur = () => {
    walking = -1;
  };
  button.onclick = () => {
    if (walking >= 0) openFix(walking);
  };
  button.onkeydown = (e) => {
    if (["ArrowRight", "ArrowLeft"].includes(e.key))
      walk(clamp(walking + (e.key === "ArrowRight" ? 1 : -1), 0, app.film.take.words.length - 1));
    else if (walking >= 0 && ["ArrowUp", "ArrowDown"].includes(e.key)) {
      remember(walking);
      pushTo(walking, app.film.take.words[walking].push + (e.key === "ArrowUp" ? 0.1 : -0.1));
      walk(walking);
    } else if (e.key === "Escape") button.blur();
    else return;
    e.preventDefault();
  };
  slider.oninput = () => {
    player.seek(Number(slider.value));
    slider.setAttribute("aria-valuetext", clock(Number(slider.value)));
  };
  slider.onpointerup = () => slider.blur();
  fileInput.onchange = () => {
    const file = fileInput.files?.[0];
    if (file) void openFile(file, false);
    fileInput.value = "";
  };
  window.ondragover = (e) => {
    e.preventDefault();
    $("app").classList.add("dropping");
  };
  window.ondragleave = (e) => {
    if (!e.relatedTarget) $("app").classList.remove("dropping");
  };
  window.ondrop = (e) => {
    e.preventDefault();
    $("app").classList.remove("dropping");
    const file = e.dataTransfer?.files[0];
    if (file) void openFile(file, false);
  };
  let timer: number | undefined;
  addEventListener(
    "pointerdown",
    () => {
      app.keyboard = false;
    },
    true,
  );
  addEventListener(
    "keydown",
    (e) => {
      app.keyboard = true;
      if (e.target instanceof HTMLInputElement && e.target.type === "text") return;
      if ((e.metaKey || e.ctrlKey) && e.key === "z") {
        e.preventDefault();
        undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const talk = e.target instanceof HTMLElement && e.target.dataset.id === "talk";
      if (e.code === "Space" && (e.target === document.body || talk)) {
        if (!talk && !["arrival", "ready", "wait"].includes(app.ui)) return;
        e.preventDefault();
        if (!e.repeat)
          timer = window.setTimeout(
            () => {
              timer = undefined;
              void startTalk();
            },
            talk ? 0 : 220,
          );
      } else if (
        e.key === "Escape" &&
        !["arrival", "ready", "wait", "saving", "talk", "fix"].includes(app.ui)
      )
        actions.back();
    },
    true,
  );
  window.onkeyup = (e) => {
    if (e.code !== "Space") return;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      if (["arrival", "ready", "wait"].includes(app.ui)) toggle();
    } else void stopTalk();
  };
  window.onpointerup = window.onpointercancel = () => {
    void stopTalk();
  };
  window.onblur = () => {
    clearTimeout(timer);
    timer = undefined;
    void stopTalk();
  };
  window.onbeforeunload = (e) => {
    if (
      unsaved(app.film) ||
      app.talk ||
      app.ui === "saving" ||
      (app.fix && app.fix.typed !== app.fix.from)
    ) {
      e.preventDefault();
      e.returnValue = true;
    }
  };
}
