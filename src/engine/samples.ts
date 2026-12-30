import { Conversion, NullTarget, Output, WavOutputFormat } from "mediabunny";
import { inputFor, type Source } from "./source.ts";
import { SAMPLE_RATE } from "./voice.ts";

export async function readSamples(source: Source, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!source.canDecode) throw new Error(source.reason ?? "Cannot read this file.");
  const samples = new Float32Array(Math.ceil(source.duration * SAMPLE_RATE));
  if (!source.hasAudio) return samples;
  using input = inputFor(source.file);
  const conversion = await Conversion.init({
    input,
    output: new Output({ format: new WavOutputFormat(), target: new NullTarget() }),
    tracks: "primary",
    // Without an explicit origin the conversion starts at the first retained track.
    trim: { start: 0 },
    video: { discard: true },
    audio: {
      codec: "pcm-f32",
      sampleRate: SAMPLE_RATE,
      numberOfChannels: 1,
      process(sample) {
        signal?.throwIfAborted();
        const offset = Math.round(sample.timestamp * SAMPLE_RATE);
        const start = Math.max(0, offset);
        const count = Math.min(sample.numberOfFrames + Math.min(0, offset), samples.length - start);
        if (count > 0)
          sample.copyTo(samples.subarray(start, start + count), {
            planeIndex: 0,
            format: "f32",
            frameOffset: start - offset,
            frameCount: count,
          });
        return sample;
      },
    },
  });
  if (!conversion.isValid) throw new Error("This browser cannot read the sound track.");
  await conversion.execute();
  return samples;
}
