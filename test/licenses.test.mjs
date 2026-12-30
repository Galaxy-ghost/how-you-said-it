import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { build } from "vite";

test("the production bundle includes notices for the page, workers and media", async () => {
  const { output } = await build({ logLevel: "error", build: { write: false } });
  const text = output.find((file) => file.fileName === "licenses.txt")?.source;
  assert.ok(text);
  const read = (path) => readFileSync(path, "utf8").trim();
  for (const name of Object.keys(JSON.parse(read("package.json")).dependencies)) {
    const { version } = JSON.parse(read(`node_modules/${name}/package.json`));
    assert.ok(text.includes(`${name} ${version}`), name);
  }
  const aac = "node_modules/@mediabunny/aac-encoder";
  for (const path of [
    "node_modules/mediabunny/LICENSE",
    "node_modules/@huggingface/transformers/LICENSE",
    `${aac}/licenses/ffmpeg/COPYING.LGPLv2.1`,
  ]) {
    assert.ok(text.includes(read(path)), path);
  }
  const ffmpeg = read(`${aac}/README.md`).match(/FFmpeg \[`([a-f0-9]{40})/)[1];
  for (const label of [
    ffmpeg,
    "workerUrl",
    "emconfigure",
    "OpenAI",
    "Silero",
    "Microsoft",
    "PP-HumanSeg",
    "Night of the Living Dead",
    ...readdirSync("public/fonts/licenses").map((file) => file.slice(0, -4)),
  ]) {
    assert.ok(text.includes(label), label);
  }
});
