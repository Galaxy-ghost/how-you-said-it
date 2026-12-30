import { env, pipeline, Tensor } from "@huggingface/transformers";
import { Silero } from "@ricky0123/vad-web/dist/models/silero";
import vad from "@ricky0123/vad-web/dist/silero_vad_v6.onnx?url";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import * as ort from "onnxruntime-web/webgpu";
import type { HeardWord } from "../score.ts";
import type { Reply, Request } from "./listen.ts";
import { align, phrases, pieces, refineEndings } from "./speech.ts";
import { measure, SAMPLE_RATE } from "./voice.ts";

ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
ort.env.wasm.numThreads = 1;
if (import.meta.env.VITE_MODEL_PATH) {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = import.meta.env.VITE_MODEL_PATH;
}
function send(message: Reply) {
  self.postMessage(message);
}
async function activity(samples: Float32Array) {
  const model = await Silero.new(ort, async () => (await fetch(vad)).arrayBuffer());
  const scores = [];
  try {
    const frame = new Float32Array(512);
    for (let i = 0; i < samples.length; i += 512) {
      frame.fill(0);
      frame.set(samples.subarray(i, i + 512));
      scores.push((await model.process(frame)).isSpeech);
    }
    return phrases(scores, samples.length / SAMPLE_RATE);
  } finally {
    await model.release();
  }
}
const revisions = {
  base: "608c49e61301901684bc36cac8f74b95ff6b5a8e",
  small: "65caa70f294b46e1c33ff820aae6b16d048ab818",
};
async function transcriber(name: keyof typeof revisions, device: "webgpu" | "wasm") {
  return pipeline("automatic-speech-recognition", `onnx-community/whisper-${name}_timestamped`, {
    revision: revisions[name],
    device,
    dtype:
      device === "webgpu"
        ? {
            encoder_model: "q4",
            decoder_model_merged: "q4f16",
          }
        : "q8",
    progress_callback(event) {
      if (event.status === "progress_total")
        send({ stage: "download", loaded: event.loaded, total: event.total });
    },
  });
}
type Whisper = Awaited<ReturnType<typeof transcriber>>;

async function detectLanguage(asr: Whisper, audio: Float32Array) {
  const { input_features } = await asr.processor(audio);
  const ids = await asr.model.generate({
    inputs: input_features,
    decoder_input_ids: [asr.tokenizer.convert_tokens_to_ids("<|startoftranscript|>")],
    max_new_tokens: 1,
  });
  if (!(ids instanceof Tensor)) throw new Error("Could not detect the language.");
  const token = asr.tokenizer.decode(ids.tolist()[0]);
  return token.match(/<\|([a-z]{2,3})\|>/)?.[1] ?? "en";
}

async function run({ samples, language, harder }: Request) {
  const spans = await activity(samples);
  const words: HeardWord[] = [];
  if (spans.length) {
    const adapter = await navigator.gpu?.requestAdapter();
    const name = harder ? "small" : "base";
    let gpu = !!adapter?.features.has("shader-f16");
    let model: Whisper | undefined;
    for (const part of pieces(samples, spans)) {
      const audio = samples.subarray(
        Math.round(part.start * SAMPLE_RATE),
        Math.round(part.end * SAMPLE_RATE),
      );
      const transcribe = async (asr: Whisper) => {
        language ??= await detectLanguage(asr, audio);
        return asr(audio, { return_timestamps: "word", language, task: "transcribe" });
      };
      let result: { chunks?: { text: string; timestamp: [number, number] }[] };
      try {
        model ??= await transcriber(name, gpu ? "webgpu" : "wasm");
        result = await transcribe(model);
      } catch (error) {
        if (!gpu) throw error;
        gpu = false;
        model = await transcriber(name, "wasm");
        result = await transcribe(model);
      }
      const batch = align(result.chunks ?? [], part, spans);
      if (language === "en" || language === "english") refineEndings(batch, samples);
      words.push(...batch);
      send({ stage: "listen", language, seconds: part.end, words: batch });
    }
  }
  send({ stage: "listen", language, seconds: samples.length / SAMPLE_RATE, words: [] });
  send({ stage: "done", take: measure(samples, words) });
}
self.onmessage = ({ data }: MessageEvent<Request>) => {
  run(data).catch((error) => send({ stage: "error", message: error.message ?? String(error) }));
};
