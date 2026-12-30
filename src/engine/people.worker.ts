import { VideoSampleSink } from "mediabunny";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import { env, InferenceSession, Tensor } from "onnxruntime-web/webgpu";
import { type FilmFrame, height, packMask } from "./cutouts.ts";
import { inputFor } from "./source.ts";

env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
env.wasm.numThreads = 1;

const model = "clickup/pp-humansegv2-lite-onnx";
const revision = "038128d0f16f3fc21bd775409e817b5e90786d15";

async function modelBytes(file: string) {
  const pinned = `https://huggingface.co/${model}/resolve/${revision}/`;
  const key = pinned + file;
  const cache = await self.caches?.open("how-you-said-it-people").catch(() => undefined);
  const saved = await cache?.match(key).catch(() => undefined);
  const local = import.meta.env.VITE_MODEL_PATH;
  const response = saved ?? (await fetch(local ? `${local}${model}/${file}` : key));
  if (!response.ok) throw new Error("Could not load the people model.");
  if (cache) {
    try {
      // The download redirects to a temporary signed URL. Keep both shapes under the pinned revision.
      if (!saved) await cache.put(key, response.clone());
      for (const request of await cache.keys()) {
        if (!request.url.startsWith(pinned)) await cache.delete(request);
      }
    } catch {
      // Private browsing or a full cache should not stop detection.
    }
  }
  return response.arrayBuffer();
}

async function segmenter(width: number) {
  const bytes = await modelBytes(width === 320 ? "model-320x192.onnx" : "model.onnx");
  if (navigator.gpu) {
    try {
      return await InferenceSession.create(bytes, { executionProviders: ["webgpu"] });
    } catch {
      // Some adapters advertise WebGPU but cannot start a compute session.
    }
  }
  return InferenceSession.create(bytes, { executionProviders: ["wasm"] });
}

// Keep each person only if the region has a confident core. Small enclosed
// gaps (glasses, teeth or a shirt collar) should never show the type through.
function cleanMask(width: number) {
  const size = width * height;
  const visited = new Uint8Array(size);
  const queue = new Uint16Array(size);
  return (mask: Uint8Array, confidence: Float32Array) => {
    let tail = 0;
    function visit(i: number, color: number) {
      if (visited[i] || mask[i] !== color) return;
      visited[i] = 1;
      queue[tail++] = i;
    }
    for (const color of [1, 0]) {
      visited.fill(0);
      for (let start = 0; start < size; start++) {
        if (visited[start] || mask[start] !== color) continue;
        tail = 0;
        visit(start, color);
        let edge = false,
          certain = 0,
          peak = 0;
        for (let j = 0; j < tail; j++) {
          const i = queue[j],
            x = i % width;
          if (confidence[i] > 0.985) {
            certain++;
            peak = Math.max(peak, confidence[i]);
          }
          if (x === 0 || x === width - 1 || i < width || i >= size - width) edge = true;
          if (x > 0) visit(i - 1, color);
          if (x < width - 1) visit(i + 1, color);
          visit(i - width, color);
          visit(i + width, color);
        }
        const discard = color
          ? peak < 0.995 || certain < Math.max(size * 0.001, tail * 0.02)
          : !edge && tail < size * 0.01;
        if (discard) for (let j = 0; j < tail; j++) mask[queue[j]] = 1 - color;
      }
      if (!mask.includes(1)) return;
    }
  };
}

function segment(width: number, model: InferenceSession) {
  const size = width * height;
  const rgb = new Float32Array(3 * size);
  const input = new Tensor("float32", rgb, [1, 3, height, width]);
  const confidence = new Float32Array(size);
  const mask = new Uint8Array(size);
  const clean = cleanMask(width);
  let first = true;
  return async (rgba: Uint8ClampedArray) => {
    let change = 0;
    for (let i = 0; i < size; i++) {
      const r = rgba[i * 4] / 127.5 - 1,
        g = rgba[i * 4 + 1] / 127.5 - 1,
        b = rgba[i * 4 + 2] / 127.5 - 1;
      change +=
        Math.abs(r - rgb[i]) + Math.abs(g - rgb[i + size]) + Math.abs(b - rgb[i + 2 * size]);
      rgb[i] = r;
      rgb[i + size] = g;
      rgb[i + size * 2] = b;
    }
    const cut = first || (change * 127.5) / (3 * size) > 22;
    first = false;
    const result = await model.run({ x: input });
    const scores = result[model.outputNames[0]].data as Float32Array;
    for (let i = 0; i < size; i++) {
      const score = scores[i + size];
      // Resist small changes at a still edge, but follow large movements immediately.
      const delta = score - confidence[i];
      confidence[i] += delta * (cut || Math.abs(delta) > 0.55 ? 1 : 0.35);
      mask[i] = Number(confidence[i] > (!cut && mask[i] ? 0.35 : 0.48));
    }
    clean(mask, confidence);
    return { cut, runs: packMask(mask) };
  };
}

async function read(file: File, width: number) {
  using input = inputFor(file);
  const track = await input.getPrimaryVideoTrack();
  if (!track) return;
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const session = await segmenter(width);
  try {
    const process = segment(width, session);
    let previous: FilmFrame | undefined;
    let visible = false;
    const publish = (frame: FilmFrame) => {
      visible = frame.runs.length > 0;
      self.postMessage(frame, { transfer: [frame.runs.buffer] });
    };
    for await (const sample of new VideoSampleSink(track).samples()) {
      const start = sample.timestamp,
        end = start + sample.duration;
      try {
        if (end <= 0) continue;
        sample.draw(context, 0, 0, width, height);
      } finally {
        sample.close();
      }
      const { cut, runs } = await process(context.getImageData(0, 0, width, height).data);
      if (previous) {
        // Presentation timestamps define the hold on variable-rate film.
        previous.end = start;
        if ((previous.cut || !visible) && !cut && !runs.length) previous.runs = new Uint8Array();
        publish(previous);
      }
      previous = { start, end, cut, runs };
    }
    if (previous) publish(previous);
  } finally {
    await session.release();
  }
}

self.onmessage = ({ data }: MessageEvent<{ file: File; width: number }>) => {
  read(data.file, data.width)
    .then(() => self.postMessage(null))
    .catch((error) => {
      console.warn("People detection unavailable", error);
      self.postMessage(null);
    });
};
