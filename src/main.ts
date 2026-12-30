import { applyCorrections, listCorrections } from "./engine/corrections.ts";
import { unpackPeople } from "./engine/cutouts.ts";
import { controls } from "./page/controls.ts";
import { start } from "./page/draw.ts";
import { fit, show } from "./page/layout.ts";
import { demo, demoDownload } from "./page/open.ts";
import { player } from "./page/player.ts";
import { rooms } from "./page/rooms.ts";
import { $, app, calm, canvas, el, init, settings } from "./page/state.ts";
import type { Take } from "./score.ts";
import { loadLetters } from "./type/fonts.ts";
import { picture } from "./type/picture.ts";
import "./page/label.ts";

// Nothing on this page needs the painter, so it can still speak in the letters of the film.
function unavailable(rows: [text: string, force: number][], action: string) {
  const main = $("app");
  main.className = "here unavailable";
  const lines = rows.map(([text, force]) => {
    const word = el("land-word");
    word.style.flexGrow = String(0.16 + 1.1 * force ** 1.4);
    word.set({ text, weight: 0.06 + 0.9 * force });
    return word;
  });
  main.replaceChildren(
    el("h1", { textContent: `${rows.map(([text]) => text).join(" ")}.` }),
    el("div", { className: "rows", ariaHidden: "true" }, ...lines),
    el("p", { textContent: action }),
  );
}
async function run() {
  const initial = rooms({
    vw: innerWidth,
    vh: innerHeight,
    phone: innerWidth < 760,
    arrival: true,
    aspect: 4 / 3,
    whole: false,
    lines: 2,
  });
  // A browser can switch graphics devices during startup. Invalidate all GPU objects on loss.
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    app.pic = picture(canvas, settings());
    if (app.started) fit();
  });
  try {
    init(
      picture(canvas, {
        limit: 1,
        language: "en",
        calm: calm.matches,
        free: true,
        reach: 1,
        film: 4 / 3,
      }),
      initial,
    );
  } catch {
    unavailable(
      [
        ["This browser", 0.35],
        ["cannot draw", 0.9],
        ["the words", 0.6],
      ],
      "Turn on graphics acceleration and reload, or open this page in a browser with WebGL2.",
    );
    return;
  }
  const [data] = await Promise.all([
    fetch("./demo/scene.json").then((r) => r.json() as Promise<Take>),
    loadLetters("How You Said It"),
  ]);
  app.rules = listCorrections();
  app.original = app.take = applyCorrections(
    { ...data, envelope: Float32Array.from(data.envelope) },
    app.rules,
  );
  document
    .querySelector<HTMLElementTagNameMap["land-word"]>("#drop land-word")
    ?.set({ text: "Let go to open it", weight: 0.9 });
  controls();
  const signal = demoDownload.signal;
  const people = fetch("./demo/scene.people", { signal })
    .then((r) => r.blob())
    .then(unpackPeople);
  player.demo();
  show("arrival");
  start();
  app.started = true;
  new ResizeObserver(fit).observe($("app"));
  void loadLetters(app.take.words.map((w) => w.text.toUpperCase()).join(" ")).catch(() => {});
  void people
    .then((p) => {
      if (!signal.aborted) app.people = p;
    })
    .catch(() => {});
  void demo();
}
run().catch((error) => {
  console.error(error);
  unavailable(
    [
      ["Could not load", 0.45],
      ["the letters", 0.9],
    ],
    "Check your connection and reload the page.",
  );
});
