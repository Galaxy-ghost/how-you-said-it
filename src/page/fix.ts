import {
  key as clean,
  correct,
  forgetCorrection,
  listCorrections,
  rememberCorrection,
} from "../engine/corrections.ts";
import type { Take, Word } from "../score.ts";
import { loadLetters } from "../type/fonts.ts";
import { letters } from "../type/lines.ts";
import { walk } from "./controls.ts";
import { render, show } from "./layout.ts";
import { resume } from "./open.ts";
import { player } from "./player.ts";
import { $, app, canvas, clock, type Edit, el, type Fix } from "./state.ts";

const ending = (s: string) => s.match(/[\p{P}]+$/u)?.[0] ?? "";
export const spelling = () => document.querySelector<HTMLInputElement>(".field:not([inert])");
export const tagWidth = () => ((app.fix?.list.length ?? 0) > 1 ? (app.phone ? 52 : 74) : 0);
export function field() {
  const input = el("input", {
    type: "text",
    className: "field",
    spellcheck: false,
    autocapitalize: "off",
    autocomplete: "off",
    enterKeyHint: "done",
    ariaLabel: "Right spelling",
    maxLength: 120,
  });
  input.oninput = () => {
    if (!app.fix) return;
    const typed = input.value.trim();
    void loadLetters(typed.toUpperCase(), { language: app.film.languageCode }).catch(() => {});
    relist(app.fix, app.fix.index, typed, app.fix.picked);
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      fix(true);
    }
    if (e.key === "Escape") closeFix();
  };
  return input;
}

function relist(f: Fix, index: number, typed: string, picked: number[]) {
  const next = matches(index, typed);
  const same =
    f.list.length === next.list.length &&
    f.list.every((p, i) => p.index === next.list[i].index && p.alike === next.list[i].alike);
  if (!same) {
    $("tags").replaceChildren();
    f.picked = picked.filter((i) => next.alike.includes(i));
  }
  Object.assign(f, next, { index, typed });
  spell(false);
}
// Listening replaces the words while a spelling is open, so the spelling has to find its word again.
export function keepFix() {
  const f = app.fix;
  if (!f) return;
  const { words } = app.film.take;
  const find = (index: number) => {
    const word = f.list.find((p) => p.index === index)?.word;
    const found = word && match(words, word);
    return found ? words.indexOf(found) : -1;
  };
  const index = find(f.index);
  if (index < 0) closeFix();
  else relist(f, index, f.typed, f.picked.map(find));
}

function match(words: Word[], edit: Pick<Word, "start" | "heard">) {
  let distance = 0.75,
    found: Word | undefined;
  for (const w of words) {
    const delta = Math.abs(w.start - edit.start);
    if (delta < distance && w.id >= 0 && clean(w.heard) === clean(edit.heard)) {
      distance = delta;
      found = w;
    }
  }
  return found;
}
export function reapply(take: Take) {
  if (!app.film.edits.length) return take;
  take = { ...take, words: take.words.slice() };
  for (const edit of app.film.edits) {
    const w = match(take.words, edit);
    if (!w) continue;
    if ("push" in edit.change) take.words[take.words.indexOf(w)] = { ...w, push: edit.change.push };
    else take = correct(take, w.id, edit.change.text, !edit.change.all).take;
  }
  return take;
}
export function openFix(index: number, resume = player.playing) {
  const { words } = app.film.take,
    word = words[index];
  if (!word || word.id < 0) return;
  player.pause();
  const typed = word.text.slice(0, word.text.length - ending(word.text).length);
  app.fix = {
    index,
    resume,
    ...matches(index, typed),
    picked: [],
    from: typed,
    typed,
    byKeyboard: app.keyboard,
  };
  spell(false);
  show("fix");
  const input = spelling();
  if (input) {
    input.value = typed;
    input.focus({ preventScroll: true });
    input.select();
  }
}
function matches(index: number, typed: string) {
  const { words } = app.film.take;
  const word = words[index];
  const result = correct(app.film.take, word.id, typed || word.text);
  const only = !result.correction;
  const changed = new Set(result.changedIds);
  const kept = new Set(result.take.words.map((w) => w.id));
  const same: number[] = [],
    alike: number[] = [];
  words.forEach((w, i) => {
    if (w.id < 0) return;
    if (
      i === index ||
      (!only &&
        (changed.size
          ? changed.has(w.id) && kept.has(w.id)
          : clean(w.heard) === result.correction?.heard))
    )
      same.push(i);
    else if (!only && result.similarIds.includes(w.id)) alike.push(i);
  });
  const visible = same.slice(0, 9);
  if (!visible.includes(index)) visible[visible.length - 1] = index;
  const list = visible.concat(alike.slice(0, 9 - visible.length)).map((i) => ({
    index: i,
    word: words[i],
    letters: letters(words[i]),
    alike: alike.includes(i),
    ink: app.pic.ink(i),
    off: false,
  }));
  return { same, only, list, alike };
}
export function spell(only: boolean) {
  if (!app.fix) return;
  const { list, index, picked, typed } = app.fix;
  for (const part of list) {
    part.off = only ? part.index !== index : part.alike && !picked.includes(part.index);
    part.letters = letters({
      ...part.word,
      text: part.off ? part.word.text : (typed || " ") + ending(part.word.text),
    });
  }
  if (app.ui === "fix") render();
}
export function fix(all: boolean) {
  const f = app.fix;
  if (!f?.typed) return;
  if (f.typed !== f.from || f.picked.length) {
    const word = f.list.find((p) => p.index === f.index)?.word;
    if (!word) return;
    const count = app.film.edits.length;
    let rule = null;
    for (const selected of [
      word,
      ...(all ? f.list.filter((p) => f.picked.includes(p.index)).map((p) => p.word) : []),
    ]) {
      const whole = all && selected === word;
      const edit: Edit = {
        start: selected.start,
        heard: selected.heard,
        change: { text: f.typed, all: whole },
      };
      const w = match(app.film.take.words, edit);
      if (!w) continue;
      const result = correct(app.film.take, w.id, f.typed, !whole);
      app.film.take = result.take;
      app.film.edits.push(edit);
      if (result.correction) rule = result.correction;
    }
    const saved = rule,
      previous = listCorrections().find((r) => r.heard === saved?.heard);
    const n = all ? f.same.length + f.picked.length : 1;
    app.said = saved
      ? n > 1
        ? `${f.typed}, in ${n} places. It will know next time.`
        : `${f.typed}. It will know next time.`
      : `${f.typed}, only here.`;
    if (saved)
      try {
        rememberCorrection(saved);
        for (const edit of app.film.edits.slice(count)) edit.rule = saved.heard;
      } catch {
        app.said = "Changed here. This browser could not keep the name.";
      }
    app.film.dirty = true;
    app.film.undo.push(() => {
      app.film.edits.length = count;
      app.film.take = reapply(app.film.original);
      if (saved)
        try {
          if (previous) rememberCorrection(previous);
          else forgetCorrection(saved.heard);
        } catch {
          app.said = "This browser could not change the saved name.";
        }
    });
  }
  closeFix();
}
export function closeFix() {
  if (!app.fix) return;
  const { byKeyboard, index, resume: play } = app.fix;
  const word = app.fix.list.find((p) => p.index === index)?.word;
  app.fix = null;
  $("tags").replaceChildren();
  if (play && !byKeyboard && !player.playing && $("told").hidden) player.play();
  resume();
  if (byKeyboard) {
    $("cursor").focus();
    const id = word?.id;
    walk(app.film.take.words.findIndex((w) => w.id === id));
  }
}
export function tags() {
  if (!app.fix) return;
  const box = $("tags"),
    k = canvas.clientWidth / canvas.width,
    { list, picked } = app.fix;
  if (list.length < 2) return;
  box.style.setProperty("--tag", `${tagWidth()}px`);
  if (!box.childElementCount)
    for (const p of list) {
      if (!p.alike) {
        box.append(el("span", { textContent: clock(p.word.start) }));
        continue;
      }
      const b = el("button", {
        textContent: picked.includes(p.index) ? "Not this" : "This too",
        ariaLabel: `${p.word.text} at ${clock(p.word.start)} sounds like it. Change it too.`,
      });
      b.setAttribute("aria-pressed", String(picked.includes(p.index)));
      b.onclick = () => {
        const on = picked.indexOf(p.index);
        if (on < 0) picked.push(p.index);
        else picked.splice(on, 1);
        b.setAttribute("aria-pressed", String(on < 0));
        b.textContent = on < 0 ? "Not this" : "This too";
        spell(false);
        spelling()?.focus();
      };
      box.append(b);
    }
  list.forEach((p, i) => {
    const c = app.view.cells.find((c) => c.index === p.index);
    const child = box.children[i] as HTMLElement;
    child.style.transform = c
      ? `translateY(${(c.y + c.h / 2) * k}px) translateY(-50%)`
      : "translateY(-200vh)";
  });
}
