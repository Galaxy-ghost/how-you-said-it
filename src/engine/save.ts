import {
  type AudioCodec,
  AudioSampleSink,
  AudioSampleSource,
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
import type { Painter, Take } from "../score.ts";
import { encodingIssue, inputFor, type Source, videoConfig } from "./source.ts";

export type SaveOptions = {
  handle?: FileSystemFileHandle;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
};
type VideoOptions = SaveOptions & { size?: { width: number; height: number } };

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
  const directory = handle ? null : await navigator.storage?.getDirectory?.().catch(() => null);
  const scratch = await directory
    ?.getFileHandle(crypto.randomUUID(), { create: true })
    .catch(() => null);
  const destination = handle ?? scratch;
  let disk: FileSystemWritableFileStream | undefined;
  let output: Output | undefined;
  try {
    disk = await destination?.createWritable();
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
    else if (scratch) {
      // Let the browser back the returned Blob independently before deleting the working file.
      const stored = await scratch.getFile();
      const blob = await new Response(stored.stream()).blob();
      signal?.throwIfAborted();
      file = new File([blob], name, { type });
    } else if (target instanceof BufferTarget && target.buffer)
      file = new File([target.buffer], name, { type });
    else throw new Error("The encoder produced an empty file.");
    onProgress?.(1);
    return file;
  } catch (error) {
    if (output && output.state !== "finalized") await output.cancel();
    await disk?.abort().catch(() => {});
    signal?.throwIfAborted();
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not save the file. ${detail}`, { cause: error });
  } finally {
    if (directory && scratch) await directory.removeEntry(scratch.name);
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

function picture(source: Source, painter: Painter) {
  const { width, height, rotation } = source;
  painter.resize(width, height);
  if (!rotation) return { canvas: painter.canvas, rotate: null };
  const swap = rotation % 180 !== 0;
  const canvas = new OffscreenCanvas(swap ? height : width, swap ? width : height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the rotated picture.");
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((-rotation * Math.PI) / 180);
  return { canvas, rotate: () => context.drawImage(painter.canvas, -width / 2, -height / 2) };
}

export async function saveVideo(
  original: Source,
  take: Take,
  painter: Painter,
  options: VideoOptions = {},
): Promise<File> {
  const { signal, onProgress, size } = options;
  signal?.throwIfAborted();
  const source = !original.hasVideo && size ? { ...original, ...size } : original;
  const issue = source === original ? original.reason : await encodingIssue(source);
  if (issue) throw new Error(issue);
  const { file, width, height, rotation, frameRate, duration, audioCodec } = source;
  const name = `${file.name.replace(/\.[^.]+$/, "")}-captioned.mp4`;
  return writeFile(new Mp4OutputFormat(), name, "video/mp4", options, async (output) => {
    using input = inputFor(file);
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const { canvas, rotate } = picture(source, painter);
    const frames = new CanvasSource(canvas, videoConfig(source));
    output.addVideoTrack(frames, { rotation, frameRate: video ? undefined : frameRate });
    let sound: AsyncGenerator<number, void> | undefined;
    if (audio && audioCodec) {
      const dest = output.format.getSupportedAudioCodecs().includes(audioCodec)
        ? new EncodedAudioPacketSource(audioCodec)
        : new AudioSampleSource({ codec: "pcm-s16" });
      output.addAudioTrack(dest);
      sound = audioPackets(audio, dest, signal);
    }
    await output.start();
    let audioTime = -Infinity;
    const draw = async (time: number, length: number, frame: OffscreenCanvas | null) => {
      signal?.throwIfAborted();
      painter.draw(time, frame, take);
      rotate?.();
      await frames.add(time, length);
      while (sound && audioTime < time + length) audioTime = (await sound.next()).value ?? Infinity;
      onProgress?.(Math.max(0, Math.min(0.99, time / duration)));
    };
    try {
      if (video) {
        const image = new OffscreenCanvas(width, height);
        const context = image.getContext("2d");
        if (!context) throw new Error("Could not draw the source video.");
        for await (const sample of new VideoSampleSink(video).samples()) {
          try {
            if (sample.timestamp + sample.duration <= 0) continue;
            sample.draw(context, 0, 0, width, height);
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
