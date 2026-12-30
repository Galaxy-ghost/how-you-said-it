import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

test("the local outline painter draws every script below a sub-path", async (t) => {
  const outDir = await mkdtemp(join(tmpdir(), "letters-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const config = {
    configFile: false,
    logLevel: "error",
    build: {
      outDir,
      lib: {
        entry: { fonts: "src/type/fonts.ts", glyphs: "src/type/glyphs.ts" },
        formats: ["es"],
        fileName: (_, name) => `${name}.js`,
      },
    },
  };
  await build({ ...config, base: "./" });
  await writeFile(
    join(outDir, "index.html"),
    '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#0c0a09}canvas{display:block}</style><canvas></canvas>',
  );
  const server = await preview({
    ...config,
    base: "/how-you-said-it/",
    preview: { host: "127.0.0.1", port: 0 },
  });
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
    args: ["--use-angle=gl", "--ignore-gpu-blocklist", "--disable-accelerated-video-decode"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = server.resolvedUrls.local[0];
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto(url);
  const failures = await page.evaluate(async () => {
    const { letters, lettersFor, pieces, loadLetters, hasLetters } = await import("./fonts.js");
    const { traceLetter, writeLetter, stemRange } = await import("./glyphs.js");
    const samples = [
      ["vi", "TÔI NGHE BẠN"],
      ["ru", "Я СЛЫШУ ТЕБЯ"],
      ["el", "ΣΕ ΑΚΟΎΩ"],
      ["zh", "我听见你的声音"],
      ["zh-Hant", "聽見你的聲音"],
      ["ja", "あなたの声が聞こえる"],
      ["ko", "네 목소리가 들려"],
      ["ar", "أَسْمَعُ صَوْتَكَ"],
      ["hi", "तुम्हारी आवाज़"],
      ["bn", "তোমার কণ্ঠস্বর"],
      ["th", "เสียงของเธอ"],
      ["he", "אני שומע אותך"],
    ];
    const errors = [];
    const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const probe = new OffscreenCanvas(64, 64).getContext("2d", { willReadFrequently: true });
    const canvas = document.querySelector("canvas");
    canvas.width = 1080;
    canvas.height = samples.length * 102 + 18;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const inks = ["#ff3b14", "#ffba00", "#fffaf0", "#14c792", "#4a97fe"];
    for (const [index, [language, text]] of samples.entries()) {
      await loadLetters(text, { language });
      const face = lettersFor(language);
      if (!hasLetters(text, { language })) errors.push(text);
      // Connected words share a cell. Also check that each grapheme has ink on its own.
      for (const { segment: c } of graphemes.segment(text)) {
        if (c === " ") continue;
        const path = new Path2D();
        traceLetter(face, c, { x: 0, y: 0, w: 64, h: 64 }, 0.5, path);
        probe.clearRect(0, 0, 64, 64);
        probe.fill(path);
        if (
          !probe.getImageData(0, 0, 64, 64).data.some(Boolean) ||
          (c !== "O" && face.glyph(c) === face.glyph("O"))
        )
          errors.push(c);
      }
      const cells = pieces(text);
      if (language === "ar" || language === "he") cells.reverse();
      const widths = cells.map((c) =>
        c === " " ? 0.4 : Math.max(0.35, face.glyph(c).widths[1] / face.glyph(c).height),
      );
      const unit = (canvas.width - 36) / widths.reduce((a, b) => a + b);
      let x = 18;
      for (const [i, c] of cells.entries()) {
        const width = widths[i] * unit;
        if (c !== " ") {
          const g = face.glyph(c);
          const box = { x, y: 18 + 102 * index, w: width - 6, h: 90 };
          const weight = 0.3 + (0.45 * ((index + i) % 5)) / 4;
          const path = new Path2D();
          traceLetter(face, c, box, weight, path);
          ctx.fillStyle = inks[index % inks.length];
          ctx.fill(path);
          const pixels = ctx.getImageData(x, box.y, box.w, box.h).data;
          const out = new Float32Array(g.points[0].length * 3);
          const end = writeLetter(face, c, box, weight, out, 0);
          const [thin, black] = stemRange(face, box.w / box.h, c);
          if (
            !pixels.some((value, k) => k % 4 === 3 && value > 128) ||
            !end ||
            !out.every(Number.isFinite) ||
            !(black > thin) ||
            (g === face.glyph("O") && c !== "O")
          )
            errors.push(c);
        }
        x += width;
      }
    }
    for (const text of ["हिन्दी", "বাংলা", "السَّلَامُ", "پنجابی", "ਪੰਜਾਬੀ"]) {
      if (pieces(text).length !== 1) errors.push(text);
    }
    for (const word of [
      "İĞŞ",
      "ŁÓDŹ",
      "ҘҢӨ",
      "Ӣ",
      "Ọ̀ṢẸ́",
      "አማርኛ",
      "ខ្មែរ",
      "ສຽງ",
      "မြန်မာ",
      "தமிழ்",
      "ಕನ್ನಡ",
      "മലയാളം",
      "తెలుగు",
      "ગુજરાતી",
      "ਪੰਜਾਬੀ",
      "සිංහල",
      "བོད་སྐད",
      "ქართული",
      "Հայերեն",
      "فارسی",
      "اُردُو",
      "ଓଡ଼ିଆ",
      "ᠮᠣᠩᠭᠣᠯ",
      "𠮟",
      "힣",
      "㑳",
    ]) {
      await loadLetters(word);
      if (!hasLetters(word) || pieces(word).some((c) => letters.glyph(c) === letters.glyph("O")))
        errors.push(word);
    }
    await loadLetters("骨", { language: "zh" });
    await loadLetters("骨", { language: "ja" });
    const zh = lettersFor("zh").glyph("骨");
    const ja = lettersFor("ja").glyph("骨");
    if (zh.points[1].toString() === ja.points[1].toString()) errors.push("regional Han forms");
    await loadLetters("🦊");
    if (hasLetters("🦊") || letters.glyph("🦊") !== letters.glyph("O")) errors.push("fallback");
    return errors;
  });
  await mkdir(".audit/engine", { recursive: true });
  await page.locator("canvas").screenshot({ path: ".audit/engine/scripts.png" });
  assert.deepEqual(
    requests.filter((request) => !request.startsWith(url) || request.includes("?")),
    [],
  );
  assert.deepEqual(failures, []);
});
