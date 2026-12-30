import type { HeardWord, Take } from "../score.ts";
import { applyCorrections, type Correction, listCorrections } from "./corrections.ts";
import { pieces, type Span } from "./speech.ts";

export type Progress =
  | { stage: "download"; loaded: number; total: number }
  | { stage: "listen"; seconds: number; words: HeardWord[]; language?: string };

export type ListenOptions = {
  corrections?: Correction[];
  harder?: boolean;
  language?: string;
  signal?: AbortSignal;
  onProgress?: (progress: Progress) => void;
};

export type Request = Pick<ListenOptions, "harder" | "language"> & { length: number };
export type Reply =
  | Progress
  | { stage: "read"; start: number; end: number }
  | { stage: "spans"; spans: Span[] }
  | { stage: "done"; take: Take }
  | { stage: "error"; message: string };

// Give speech first use of bandwidth and the GPU when a film opens.
const starting = new Set<Promise<void>>();

export async function firstWords() {
  await Promise.resolve();
  await Promise.all(starting);
}

export async function listen(samples: Float32Array, options: ListenOptions = {}): Promise<Take> {
  const { signal, onProgress, harder, language } = options;
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./listen.worker.ts", import.meta.url), { type: "module" });
  const { promise, resolve, reject } = Promise.withResolvers<Take>();
  const first = Promise.withResolvers<void>();
  starting.add(first.promise);
  const abort = () => reject(signal?.reason);
  signal?.addEventListener("abort", abort);
  try {
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.stage === "listen" && data.words.length) first.resolve();
      if (data.stage === "read") {
        const block = samples.slice(data.start, data.end);
        worker.postMessage(block, [block.buffer]);
      } else if (data.stage === "spans") worker.postMessage(pieces(samples, data.spans));
      else if (data.stage === "done") resolve(data.take);
      else if (data.stage === "error") reject(new Error(data.message));
      else onProgress?.(data);
    };
    worker.onerror = (e) => reject(new Error(e.message || "The speech worker could not start."));
    worker.postMessage({ length: samples.length, harder, language } satisfies Request);
    return applyCorrections(await promise, options.corrections ?? listCorrections());
  } finally {
    signal?.removeEventListener("abort", abort);
    first.resolve();
    starting.delete(first.promise);
    worker.terminate();
  }
}
