import type { Source } from "../engine/source.ts";
import type { Word } from "../score.ts";
export type Decoded = { audio: Float32Array; envelope: Float32Array; mouths: Word[] };

// Transfer the large PCM buffer once, after decoding and measuring the whole film off the UI thread.
export async function decode(source: Source, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./decode.worker.ts", import.meta.url), { type: "module" });
  const { promise, resolve, reject } = Promise.withResolvers<Decoded>();
  const abort = () => reject(signal.reason);
  signal.addEventListener("abort", abort);
  try {
    worker.onmessage = ({ data }: MessageEvent<Decoded | null>) =>
      data ? resolve(data) : reject(new Error("Cannot read this sound track."));
    worker.onerror = () =>
      reject(new DOMException("Could not load the audio decoder.", "NetworkError"));
    worker.postMessage(source);
    return await promise;
  } finally {
    signal.removeEventListener("abort", abort);
    worker.terminate();
  }
}
