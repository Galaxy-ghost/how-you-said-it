import { shapes } from "../engine/source.ts";
import { actions } from "./actions.ts";
import { field } from "./fix.ts";
import { player } from "./player.ts";
import { reel } from "./reel.ts";
import { type Box, rooms } from "./rooms.ts";
import { type Group, SCREENS, type Slab, type Told } from "./screens.ts";
import {
  $,
  app,
  calm,
  clock,
  codes,
  el,
  languages,
  prepare,
  seconds,
  settings,
  type UI,
} from "./state.ts";
import { startTalk, stopTalk } from "./talk.ts";

const CODE = "https://github.com/Galaxy-ghost/how-you-said-it";
type Control = HTMLElement & { spec?: Slab };
const slabs = new Map<string, Control>();

export function show(ui: UI, said: string | null = null) {
  if (ui !== app.ui) app.since = seconds();
  Object.assign(app, { ui, more: false, said, hover: -1 });
  if (ui === "arrival" || ui === "ready") app.film.base = ui;
  if (screen().told) player.pause();
  fit();
}

function screen() {
  const spec = SCREENS[app.ui]({
    ...app,
    how: app.room.how,
    playing: player.playing,
    duration: app.film.take.duration,
    shapes: app.film.source
      ? shapes(app.film.source)
          .filter((s) => s.name !== "film" || app.film.source?.hasVideo)
          .map((s) => ({
            id: s.name,
            aspect: s.width / s.height,
            text: { film: "As shot", wide: "Wide", tall: "Ta\u00adll", square: "Squ\u00adare" }[
              s.name
            ],
            rows: s.name === "wide" ? 1 : 2,
          }))
      : [],
    languages,
    language:
      languages[codes.indexOf(app.film.languageCode)] ??
      new Intl.DisplayNames(["en"], { type: "language" }).of(app.film.languageCode) ??
      app.film.languageCode,
    do: actions,
  });
  if (
    app.job.file &&
    navigator.maxTouchPoints > 0 &&
    ["saved", "words", "subtitles", "sound"].includes(app.ui) &&
    navigator.canShare?.({ files: [app.job.file] })
  ) {
    const last = spec.make.at(-1);
    if (Array.isArray(last))
      last.unshift({
        id: "share",
        text: "Share it",
        tone: "hot",
        act: actions.share,
        weight: 0.8,
        land: 1.4,
      });
  }
  if (app.film.take.words.length > 200 && ["saved", "words"].includes(app.ui))
    spec.say = "This picture shows the first 200 words. The subtitles keep them all.";
  if (app.job.file && app.said) spec.say = app.said;
  return spec;
}

export function fit() {
  const vw = $("app").clientWidth,
    vh = $("app").clientHeight;
  if (!vw || !vh) return;
  app.phone = vw < 760;
  const free = app.film.base === "arrival",
    whole = ["saving", "saved", "sound", "words", "subtitles", "names", "again"].includes(app.ui);
  const loose = free || (app.phone && app.ui === "fix");
  const ratio = app.film.shape.width / app.film.shape.height;
  const aspect = loose ? Math.min(ratio, vw / Math.max(1, vh - 270)) : ratio;
  const room = rooms({
    vw,
    vh,
    aspect,
    phone: app.phone,
    arrival: free,
    whole,
    lines: screen().lines ?? 2,
  });
  app.room = room;
  for (const id of ["pic", "reel", "say", "make"] as const) put(id, room[id]);
  put("take", "take" in room ? room.take : undefined);
  $("say").dataset.way = room.sayWay;
  if (room.pic.w && room.pic.h && !app.pic.stage.gl.isContextLost()) {
    const dpr = Math.min(2, devicePixelRatio);
    const { width, height } = app.film.shape;
    app.pic.resize(
      loose ? Math.round(room.pic.w * dpr) : width,
      loose ? Math.round(room.pic.h * dpr) : height,
    );
  }
  app.pic.configure(settings());
  prepare();
  $("app").classList.add("here");
  render();
  reel();
}
function put(id: string, b?: Box) {
  $(id).style.cssText = b
    ? `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`
    : "display:none";
}
export const inSight = () => Math.min(1, (app.room.reel.y - app.room.pic.y) / app.room.pic.h);
export function drawEdge() {
  const { y0, y1 } = app.pic.land,
    edge = $("edge"),
    percent = Math.round(app.film.limit * 100);
  const top = y1 - app.film.limit * (y1 - y0);
  edge.style.top = `${top * 100}%`;
  // The words lie below the edge, so its handle stands above it wherever there is film to stand on.
  edge.classList.toggle("over", top * $("pic").clientHeight > 40);
  edge.style.setProperty("--below", `${app.film.limit * (y1 - y0) * $("pic").clientHeight}px`);
  const tab = edge.querySelector("span");
  if (tab)
    tab.textContent = app.film.limit === 1 ? "Pull for more film" : `The voice takes ${percent}%`;
  edge.setAttribute("aria-valuenow", String(percent));
  edge.setAttribute("aria-valuetext", `${percent} percent of the picture`);
}
export function render() {
  const spec = screen(),
    sides = "take" in app.room;
  const focused = document.activeElement?.closest?.(".stack, .told");
  $("app").toggleAttribute("data-arrival", app.film.base === "arrival");
  const lines = [...spec.make, ...(spec.take ?? [])],
    lands = [...spec.lands, ...(spec.takeLands ?? [])];
  // With land on both sides of the picture, what is left to do stands to the right of it.
  const left = sides ? (spec.take ? spec.make.length : 0) : lines.length,
    way = app.room.way ?? spec.under ?? "row";
  fill($("make"), lines.slice(0, left), lands, way);
  fill($("take"), lines.slice(left), lands.slice(left), way);
  tell(spec.told);
  const done = spec.make.flatMap((s) => (Array.isArray(s) ? s : [])).find((s) => s.progress === 1);
  const aloud = [
    ...(spec.told?.rows ?? []).map(([text]) => text),
    spec.told?.text,
    done && `${done.text}. ${done.small}`,
  ]
    .filter(Boolean)
    .join(" ");
  if ($("aloud").textContent !== aloud) $("aloud").textContent = aloud;
  const undo =
    (app.film.undo.length > 0 || app.film.previous) && (app.ui === "ready" || app.ui === "arrival");
  const text = spec.say || (spec.told ? "" : " ");
  const say = $("say").querySelector("p");
  if (say && say.textContent !== text) say.textContent = text;
  $("undo").hidden = !undo;
  $("say").querySelector("land-word")?.set({ text: "How You Said It", weight: 0.8 });
  $("edge").hidden = app.ui !== "ready" || !app.film.source?.hasVideo;
  drawEdge();
  $("cursor").hidden = !(app.ui === "ready" || app.ui === "arrival" || app.ui === "wait");
  if (
    focused &&
    app.keyboard &&
    !document.activeElement?.closest?.(".stack:not(.going), .told, #pic")
  )
    $("make").querySelector<HTMLElement>("button:not([inert]), input")?.focus();
}

// Slabs keep their identity from one screen to the next, so land moves between them instead of being swapped.
function fill(stack: HTMLElement, lines: Group[], lands: number[], way: string) {
  stack.dataset.way = way;
  const upright = way === "column",
    kept = new Set<Element>(),
    all = lands.reduce((a, b) => a + b, 0);
  lines.forEach((spec, i) => {
    let line = stack.querySelector<HTMLElement>(`:scope > .line[data-i="${i}"]`);
    if (!line) {
      line = el("div", { className: "line" });
      line.dataset.i = String(i);
    }
    const note = "note" in spec,
      kind = "kind" in spec ? spec.kind : null,
      shapes = kind === "shapes";
    const list = Array.isArray(spec) ? spec : note ? [] : spec.slabs;
    line.classList.toggle("shapes", shapes);
    line.classList.toggle("small", kind === "small");
    line.classList.toggle("note", note);
    if (note)
      line.innerHTML = `<span><button data-demo>Edit this film</button> ·  Night of the Living Dead, 1968, public domain. <a href="${CODE}">The code</a> · <a href="./licenses.txt">Licenses</a></span>`;
    if (note) {
      const button = line.querySelector("button");
      if (button) button.onclick = actions.demo;
      if (stack.children[i] !== line) stack.insertBefore(line, stack.children[i] ?? null);
      return;
    }
    const across = list.reduce((sum, s) => sum + s.land, 0);
    line.style.setProperty("--land", String(upright ? lands[i] / Math.min(1, all) : across));
    line.style.height = "";
    if (shapes && across) line.style.height = upright ? `${app.room.make.w / across}px` : "";
    list.forEach((s, k) => {
      const e = dress(s);
      if (line.children[k] !== e) line.insertBefore(e, line.children[k] ?? null);
      kept.add(e);
    });
    for (const e of [...line.children]) if (!kept.has(e) && !note) drop(e);
    if (stack.children[i] !== line) stack.insertBefore(line, stack.children[i] ?? null);
  });
  for (const line of [...stack.children].slice(lines.length)) {
    for (const e of line.children) slabs.delete(e.getAttribute("data-id") ?? "");
    line.remove();
  }
}

function drop(e: Element) {
  if (e.classList.contains("going")) return;
  slabs.delete(e.getAttribute("data-id") ?? "");
  if (calm.matches) return e.remove();
  e.classList.add("going");
  e.setAttribute("inert", "");
  setTimeout(() => e.remove(), 200);
}

function dress(s: Slab) {
  let e = slabs.get(s.id);
  if (!e) {
    e = s.field
      ? field()
      : el(s.act || s.hold ? "button" : "div", { className: "slab" }, el("land-word"), el("small"));
    e.dataset.id = s.id;
    slabs.set(s.id, e);
    if (!s.field && !calm.matches && app.started) {
      e.classList.add("coming");
      requestAnimationFrame(() => requestAnimationFrame(() => e?.classList.remove("coming")));
    }
    if (e.tagName === "BUTTON") live(e);
  }
  e.spec = s;
  e.style.setProperty("--land", String(s.land));
  if (s.field) return e;
  e.className = `slab ${s.tone ?? ""} ${e.classList.contains("coming") ? "coming" : ""}`;
  const word = e.querySelector("land-word"),
    small = e.querySelector("small");
  if (small && small.textContent !== (s.small ?? "")) small.textContent = s.small ?? "";
  if (small) small.hidden = !s.small;
  if (s.pressed != null) e.setAttribute("aria-pressed", String(s.pressed));
  else e.removeAttribute("aria-pressed");
  word?.set({
    text: s.text,
    weight: s.weight,
    progress: s.progress,
    rows: s.rows,
    voice: s.voice && !calm.matches ? voiceIn : undefined,
  });
  if (s.label) e.setAttribute("aria-label", s.label);
  else e.removeAttribute("aria-label");
  if (s.progress != null) {
    e.setAttribute("role", "progressbar");
    e.setAttribute("aria-valuenow", String(Math.round(s.progress * 100)));
    e.setAttribute("aria-label", s.text.replace("\u00ad", ""));
  }
  if (e instanceof HTMLButtonElement) e.disabled = !!s.off;
  e.classList.toggle("held", app.ui === "talk" && s.hold);
  return e;
}

function live(e: Control) {
  const word = e.querySelector("land-word");
  const warm = (on: boolean) => {
    word?.warm(on ? 1 : 0);
    e.spec?.warm?.(on);
  };
  e.addEventListener("pointerenter", (ev) => ev.pointerType === "mouse" && warm(true));
  e.addEventListener("pointerleave", () => warm(false));
  e.addEventListener("focus", () => e.matches(":focus-visible") && warm(true));
  e.addEventListener("blur", () => warm(false));
  e.addEventListener("click", () => e.spec?.act?.());
  e.addEventListener("pointerdown", (ev) => {
    if (e.spec?.hold && !ev.button) {
      startTalk();
    }
  });
  for (const type of ["pointerup", "pointercancel"])
    e.addEventListener(type, () => e.spec?.hold && stopTalk());
  e.addEventListener("contextmenu", (ev) => e.spec?.hold && ev.preventDefault());
}

/** Loudness for letters that move with a voice. It runs through the word from left to right. */
function voiceIn(i: number, n: number) {
  if (app.talk) {
    const s = app.talk.samples;
    return s[Math.max(0, s.length - 1 - (n - 1 - i) * 3)]?.v ?? 0;
  }
  const at = player.t - (n - 1 - i) * 0.045;
  return (app.film.take.envelope[Math.max(0, Math.round(at * 100))] ?? 0) ** 1.8;
}

let toldKey = "";
function tell(told?: Told) {
  const box = $("told"),
    id = told ? JSON.stringify([app.ui, app.phone, told]) : "";
  if (told) {
    // The app may not cut a face either. It speaks below the chin, or takes the whole picture.
    const seen = inSight(),
      chin = app.pic.chin(player.t),
      whole = told.cover || chin > 0.62 * seen;
    box.classList.toggle("whole", whole);
    Object.assign(box.style, { top: `${whole ? 0 : chin * 100}%`, bottom: `${(1 - seen) * 100}%` });
  }
  if (id === toldKey) return;
  toldKey = id;
  box.hidden = !told;
  for (const element of box.querySelectorAll<HTMLElement>("[data-id]"))
    slabs.delete(element.dataset.id ?? "");
  box.replaceChildren();
  if (!told) return;
  box.style.setProperty("--sky", String(told.cover ? 0 : (told.sky ?? 1)));
  const say = (land: number, ...kids: Node[]) => {
    const line = el("div", { className: "line" }, ...kids);
    line.style.setProperty("--land", String(land));
    return line;
  };
  const black = (text: string, weight: number) => {
    const w = el("land-word"),
      s = el("div", { className: "slab black" }, w);
    s.style.setProperty("--land", "1");
    w.set({ text, weight });
    return s;
  };
  for (const [text, force] of told.rows ?? [])
    box.append(say(0.16 + 1.1 * force ** 1.4, black(text, 0.06 + 0.9 * force)));
  if (told.acts) box.append(say(told.land ?? 1, ...told.acts.map(dress)));
  if (told.text) box.append(el("p", { textContent: told.text }));
  if (told.list)
    box.append(
      el("div", { className: "list" }, ...told.list.map((line) => say(1, ...line.map(dress)))),
    );
  if (told.lines)
    box.append(
      el(
        "div",
        { className: "list", tabIndex: 0 },
        ...told.lines.map(([t, text]) =>
          el(
            "div",
            { className: "sub" },
            el("time", { textContent: clock(t) }),
            el("span", { textContent: text }),
          ),
        ),
      ),
    );
  if (told.wall && told.choose) box.append(wall(told.wall, told.picked, told.choose));
}

function wall(all: string[], picked: string | undefined, choose: (name: string) => void) {
  const box = el("div", { className: "wall", role: "group", ariaLabel: "Language" });
  const across = app.phone ? 3 : 6;
  for (let i = 0; i < all.length; i += across) {
    const line = el(
      "div",
      { className: "line" },
      ...all.slice(i, i + across).map((name) =>
        dress({
          id: `lang-${name}`,
          text: name,
          tone: "black",
          land: Math.sqrt(name.length),
          weight: name === picked ? 0.95 : 0.15,
          pressed: name === picked,
          act: () => choose(name),
        }),
      ),
    );
    line.style.setProperty("--land", "1");
    box.append(line);
  }
  return box;
}
export function drawLabels() {
  if (calm.matches) return;
  for (const e of slabs.values())
    if (e.spec?.voice && e.isConnected) e.querySelector("land-word")?.draw();
}
