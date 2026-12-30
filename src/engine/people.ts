import type { People } from "../score.ts";
import { Cutouts, type FilmFrame } from "./cutouts.ts";
import { firstWords } from "./listen.ts";
import type { Source } from "./source.ts";

export { packPeople, unpackPeople } from "./cutouts.ts";

export type PeopleOptions = {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  onPeople?: (people: People) => void;
};

export async function findPeople(source: Source, options: PeopleOptions = {}): Promise<People> {
  const { signal, onPeople, onProgress } = options;
  signal?.throwIfAborted();
  const width = source.width > source.height * 1.2 ? 320 : 192;
  const people = new Cutouts(width, source.frameRate);
  if (!source.hasVideo || !source.canDecode || typeof Worker === "undefined") {
    onProgress?.(1);
    return people;
  }
  let worker: Worker | undefined;
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const abort = () => reject(signal?.reason);
  signal?.addEventListener("abort", abort);
  try {
    await Promise.race([firstWords(), promise]);
    signal?.throwIfAborted();
    worker = new Worker(new URL("./people.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<FilmFrame | null>) => {
      if (!data) return resolve();
      try {
        people.append(data);
        if (people.frames === 1) onPeople?.(people);
        onProgress?.(Math.min(0.999, data.end / source.duration));
      } catch (error) {
        reject(error);
      }
    };
    worker.onerror = () => resolve();
    worker.postMessage({ file: source.file, width });
    await promise;
    onProgress?.(1);
    return people;
  } finally {
    signal?.removeEventListener("abort", abort);
    worker?.terminate();
  }
}
