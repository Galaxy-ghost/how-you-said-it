import { readdirSync, readFileSync } from "node:fs";
import { peopleModel, peopleRevision, whisperModel, whisperRevisions } from "./models.ts";

const read = (file: string) => readFileSync(file, "utf8").trim();
const aac = "@mediabunny/aac-encoder";

function packageLicense(name: string, version: string) {
  // These npm archives omit their license files. A version change needs the matching upstream copy.
  if (name === "onnxruntime-web" || name === "onnxruntime-common")
    return read(`public/licenses/onnxruntime-${version}.txt`);
  if (name === "@ricky0123/vad-web") return read(`public/licenses/vad-web-${version}.txt`);
  if (name === "vite")
    return read("node_modules/vite/LICENSE.md").split("# Licenses of bundled")[0].trim();
  return read(`node_modules/${name}/LICENSE`);
}

function encoderNotice(version: string) {
  const root = `node_modules/${aac}`;
  const recipe = read(`${root}/README.md`).split("## Building and development")[1];
  const commit = recipe?.match(/FFmpeg \[`([a-f0-9]{40})/)?.[1];
  if (!commit || !recipe.includes("emconfigure"))
    throw new Error("Missing FFmpeg build provenance.");
  const source = `https://github.com/Vanilagy/mediabunny/tree/v${version}/packages/aac-encoder`;
  return `AAC encoding and replacement
============================
This application uses FFmpeg (copyright the FFmpeg developers) in the
fallback AAC encoder. FFmpeg and its use here are covered by the GNU
Lesser General Public License, version 2.1 or later (LGPL-2.1-or-later).
You may modify the library for your own use and reverse engineer the
work to debug changes.

FFmpeg source archive
https://github.com/FFmpeg/FFmpeg/archive/${commit}.tar.gz
MPL-2.0 wrapper, C bridge and build recipe
${source}
${source.replace("/tree/", "/blob/")}/README.md#building-and-development

To replace the library, check out Mediabunny v${version}. Use the FFmpeg
source above with your changes. Follow the build steps below and rebuild
the package. Copy packages/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js
to the same directory as index.html in your copy of this site. Insert the
following line at the top of the site's entry script, before opening a file.

globalThis[Symbol.for('@mediabunny/aac-encoder:workerUrl')] = './mediabunny-aac-encoder.worker.js'

Reload the site. The fallback encoder will use this replacement worker.
Browsers with native AAC encoding use the native encoder first.

Installed encoder build instructions
-----------------------------------
${recipe.trim()}

${read(`${root}/licenses/ffmpeg/COPYING.LGPLv2.1`)}`;
}

export function licenses() {
  const dependencies = Object.keys(JSON.parse(read("package.json")).dependencies);
  // Transformers.js and the ONNX web runtime ship prebundled modules. Vite adds its preload helper.
  const packages = [
    ...dependencies,
    "@huggingface/jinja",
    "@huggingface/tokenizers",
    "onnxruntime-common",
    "vite",
  ];
  const notices = new Map<string, string[]>();
  function include(text: string, name: string) {
    const names = notices.get(text) ?? [];
    names.push(name);
    notices.set(text, names);
  }

  const list = packages.map((name) => {
    const { version, license, repository, homepage } = JSON.parse(
      read(`node_modules/${name}/package.json`),
    );
    const url = (repository?.url ?? repository ?? homepage).replace(/^git\+|\.git$/g, "");
    include(packageLicense(name, version), name);
    const path =
      name === aac || name === "mediabunny"
        ? `/tree/v${version}/${repository.directory ?? ""}`
        : "";
    return `${name} ${version} (${license})\n${url}${path}`;
  });

  include(read("public/licenses/whisper.txt"), "OpenAI Whisper base and small");
  const fonts = "public/fonts/licenses";
  for (const file of readdirSync(fonts).sort()) {
    const text = read(`${fonts}/${file}`).replaceAll("\r\n", "\n");
    const [copyright, ...license] = text.split("\n");
    include(license.join("\n").trim(), `${file.replace(/\.txt$/, "")}  ${copyright}`);
  }
  const { version } = JSON.parse(read(`node_modules/${aac}/package.json`));
  const ort = JSON.parse(read("node_modules/onnxruntime-web/package.json"));
  const sections = [
    "How You Said It\nThird-party software and media\n==============================",
    "Night of the Living Dead (1968). Public domain.",
    "OpenAI Whisper base and small (MIT)\nhttps://github.com/openai/whisper\n" +
      Object.entries(whisperRevisions)
        .map(([name, rev]) => `https://huggingface.co/${whisperModel(name)}/tree/${rev}`)
        .join("\n"),
    `PP-HumanSeg V2 Lite (Apache-2.0, same terms as Transformers.js)
https://github.com/PaddlePaddle/PaddleSeg/tree/release/2.9/contrib/PP-HumanSeg
https://huggingface.co/${peopleModel}/tree/${peopleRevision}`,
    "Typefaces use the SIL Open Font License 1.1. The full notices follow the software licenses.",
    "Silero VAD v6 (MIT, notice included with vad-web)\nhttps://github.com/snakers4/silero-vad",
    "Software and source repositories\n================================",
    ...list,
    read("node_modules/mediabunny/src/index.ts")
      .split("*/")[0]
      .replace(/^\/\*!|^ \* ?/gm, "")
      .trim(),
    encoderNotice(version),
    ...Array.from(
      notices,
      ([text, names]) => `${names.join("\n")}\n----------------------------------------\n${text}`,
    ),
    `Additional notices from ONNX Runtime ${ort.version}\nhttps://github.com/microsoft/onnxruntime/blob/v${ort.version}/ThirdPartyNotices.txt`,
    read(`public/licenses/onnxruntime-${ort.version}-notices.txt`),
  ];
  return sections.join("\n\n");
}
