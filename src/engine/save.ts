import {
  type AudioCodec,
  AudioSampleSink,
  type AudioSampleSource,
  BufferTarget,
  CanvasSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  FlacOutputFormat,
  type InputAudioTrack,
  MovOutputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
  type OutputFormat,
  StreamTarget,
  VideoSampleSink,
  WavOutputFormat,
} from "mediabunny";
import type { Painter, People, Take } from "../score.ts";
import { clearSavedFiles, scratchFile } from "./scratch.ts";
import {
  encodingIssue,
  evenSize,
  inputFor,
  mp4Sound,
  type Size,
  type Source,
  videoConfig,
} from "./source.ts";

export type SaveOptions = {
  handle?: FileSystemFileHandle;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
};
export type VideoOptions = SaveOptions & { size?: Size; people?: People | null };

function soundFormat(codec: AudioCodec) {
  const formats = [
    new WavOutputFormat(),
    new Mp3OutputFormat(),
    new FlacOutputFormat(),
    new OggOutputFormat(),
    new Mp4OutputFormat(),
    new MovOutputFormat(),
  ];
  const format = formats.find((f) => f.getSupportedAudioCodecs().includes(codec));
  if (!format) throw new Error("No container can copy this sound track.");
  return format;
}

export function soundExtension(source: Source) {
  if (!source.audioCodec) throw new Error("There is no sound track to save.");
  const format = soundFormat(source.audioCodec);
  return format instanceof Mp4OutputFormat ? ".m4a" : format.fileExtension;
}

async function writeFile(
  format: OutputFormat,
  name: string,
  type: string,
  options: SaveOptions,
  write: (output: Output) => Promise<void>,
) {
  const { handle, signal, onProgress } = options;
  signal?.throwIfAborted();
  await clearSavedFiles();
  const scratch = handle ? undefined : await scratchFile();
  let disk: FileSystemWritableFileStream | undefined;
  let output: Output | undefined;
  try {
    disk = handle ? await handle.createWritable() : scratch?.stream;
    const stream = disk;
    // Only commit the original file after the muxer and both encoders finish.
    const target = stream
      ? new StreamTarget(new WritableStream({ write: (chunk) => stream.write(chunk) }), {
          chunked: true,
        })
      : new BufferTarget();
    output = new Output({ format, target });
    await write(output);
    signal?.throwIfAborted();
    await output.finalize();
    signal?.throwIfAborted();
    await disk?.close();
    let file: File;
    if (handle) file = await handle.getFile();
    else if (scratch) file = new File([await scratch.handle.getFile()], name, { type });
    else if (target instanceof BufferTarget && target.buffer)
      file = new File([target.buffer], name, { type });
    else throw new Error("The encoder produced an empty file.");
    signal?.throwIfAborted();
    onProgress?.(1);
    scratch?.keep();
    return file;
  } catch (error) {
    if (output && output.state !== "finalized") await output.cancel().catch(() => {});
    await disk?.abort().catch(() => {});
    await scratch?.remove();
    signal?.throwIfAborted();
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not save the file. ${detail}`, { cause: error });
  }
}

async function* audioPackets(
  track: InputAudioTrack,
  dest: EncodedAudioPacketSource | AudioSampleSource,
  signal: AbortSignal | undefined,
) {
  if (dest instanceof EncodedAudioPacketSource) {
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      signal?.throwIfAborted();
      await dest.add(packet, { decoderConfig });
      yield packet.timestamp + packet.duration;
    }
  } else {
    for await (const sample of new AudioSampleSink(track).samples()) {
      try {
        signal?.throwIfAborted();
        await dest.add(sample);
      } finally {
        sample.close();
      }
      yield sample.timestamp + sample.duration;
    }
  }
  dest.close();
}

export async function saveSound(source: Source, options: SaveOptions = {}): Promise<File> {
  const { audioCodec, file, duration } = source;
  if (!audioCodec) throw new Error("There is no sound track to save.");
  const format = soundFormat(audioCodec);
  const name = file.name.replace(/\.[^.]+$/, "") + soundExtension(source);
  const type = format instanceof Mp4OutputFormat ? "audio/mp4" : format.mimeType;
  return writeFile(format, name, type, options, async (output) => {
    using input = inputFor(file);
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("There is no sound track to save.");
    const dest = new EncodedAudioPacketSource(audioCodec);
    output.addAudioTrack(dest);
    await output.start();
    for await (const t of audioPackets(track, dest, options.signal))
      options.onProgress?.(Math.max(0, Math.min(0.99, t / duration)));
  });
}

export async function saveVideo(
  source: Source,
  take: Take,
  painter: Painter,
  options: VideoOptions = {},
): Promise<File> {
  const { signal, onProgress, size } = options;
  signal?.throwIfAborted();
  if (source.reason) throw new Error(source.reason);
  const target = evenSize(size ?? source.sizes[0]);
  const { width, height } = target;
  if (!source.sizes.some((s) => s.width === width && s.height === height)) {
    const issue = await encodingIssue(source, target);
    if (issue) throw new Error(issue);
  }
  const { file, frameRate, duration } = source;
  const name = `${file.name.replace(/\.[^.]+$/, "")}-captioned.mp4`;
  return writeFile(new Mp4OutputFormat(), name, "video/mp4", options, async (output) => {
    using input = inputFor(file);
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const drawingError = (cause?: unknown) =>
      new Error(`Could not draw ${width} × ${height}. Try a smaller size or close other tabs.`, {
        cause,
      });
    try {
      painter.resize(width, height);
    } catch (error) {
      throw drawingError(error);
    }
    const frames = new CanvasSource(painter.canvas, videoConfig(source, target));
    output.addVideoTrack(frames, { frameRate: video ? undefined : frameRate });
    let sound: AsyncGenerator<number, void> | undefined;
    if (audio) {
      const dest = await mp4Sound(audio);
      output.addAudioTrack(dest);
      sound = audioPackets(audio, dest, signal);
    }
    await output.start();
    let audioTime = -Infinity;
    const draw = async (time: number, length: number, frame: OffscreenCanvas | null) => {
      signal?.throwIfAborted();
      try {
        painter.draw(time, frame, take, options.people ?? null);
      } catch (error) {
        throw drawingError(error);
      }
      await frames.add(time, length);
      while (sound && audioTime < time + length) audioTime = (await sound.next()).value ?? Infinity;
      onProgress?.(Math.max(0, Math.min(0.99, time / duration)));
    };
    try {
      if (video) {
        const image = new OffscreenCanvas(source.width, source.height);
        const context = image.getContext("2d");
        if (!context) throw drawingError();
        for await (const sample of new VideoSampleSink(video).samples()) {
          try {
            if (sample.timestamp + sample.duration <= 0) continue;
            sample.draw(context, 0, 0, image.width, image.height);
            if (context.isContextLost?.()) throw drawingError();
            await draw(sample.timestamp, sample.duration, image);
          } finally {
            sample.close();
          }
        }
      } else {
        for (let i = 0; i < Math.max(1, Math.round(duration * frameRate)); i++) {
          const time = i / frameRate;
          await draw(time, 1 / frameRate, null);
        }
      }
      frames.close();
      if (sound) for await (const t of sound) audioTime = t;
    } finally {
      await sound?.return();
    }
  });
}

function clock(seconds: number) {
  const ms = Math.round(seconds * 1000);
  const two = (value: number) => String(Math.floor(value)).padStart(2, "0");
  return `${two(ms / 3600000)}:${two((ms / 60000) % 60)}:${two((ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`;
}

export function saveSubtitles(take: Take) {
  const cues: string[] = [];
  let line = "",
    start = 0,
    end = 0;
  const flush = () => {
    if (line) cues.push(`${cues.length + 1}\r\n${clock(start)} --> ${clock(end)}\r\n${line}\r\n`);
    line = "";
  };
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  for (const word of take.words) {
    const units = Array.from(word.text.trim().replace(/\s+/g, " "));
    const space = line && !(cjk.test(line) && cjk.test(word.text)) ? " " : "";
    if (word.start - end > 0.7 || Array.from(line + space).length + units.length > 42) flush();
    if (!line) start = word.start;
    else line += space;
    end = word.end;
    for (let i = 0; i < units.length; i += 42) {
      line += units.slice(i, i + 42).join("");
      if (i + 42 < units.length) {
        end = word.start + ((word.end - word.start) * (i + 42)) / units.length;
        flush();
        start = end;
        end = word.end;
      }
    }
    if (/[.!?。！？]$/u.test(line)) flush();
  }
  flush();
  return new File([cues.join("\r\n")], "captions.srt", { type: "application/x-subrip" });
}
