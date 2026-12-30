import {
  ALL_FORMATS,
  type AudioCodec,
  type AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  CanvasSource,
  canEncodeAudio,
  canEncodeVideo,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  HLS,
  Input,
  type InputAudioTrack,
  Mp4OutputFormat,
  NullTarget,
  Output,
  Quality,
  type Rotation,
  VideoSampleSink,
} from "mediabunny";

export type Size = { width: number; height: number };
export type Shape = Size & { name: "film" | "wide" | "tall" | "square" };

export type Source = {
  sizes: Shape[];
  file: File;
  duration: number;
  videoEnd: number;
  width: number;
  height: number;
  rotation: Rotation;
  frameRate: number;
  hasVideo: boolean;
  hasAudio: boolean;
  audioCodec: AudioCodec | null;
  canDecode: boolean;
  canEncode: boolean;
  reason: string | null;
};

export function inputFor(file: File) {
  return new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS.filter((format) => format !== HLS),
  });
}

export function videoConfig({ frameRate }: Source, { width, height }: Size) {
  const bits = Math.ceil(width * height * frameRate * 0.15);
  const bitrate = Math.min(50_000_000, Math.max(500_000, bits));
  return { codec: "avc", quality: new Quality({ bitrate }) } as const;
}

export function evenSize({ width, height }: Size): Size {
  return { width: Math.floor(width / 2) * 2, height: Math.floor(height / 2) * 2 };
}

function candidates(source: Source): Shape[] {
  const film = evenSize(source);
  const fit = (x: number, y: number) => {
    const unit = Math.max(
      720 / Math.min(x, y),
      Math.floor(Math.min(film.width / x, film.height / y)),
    );
    return { width: x * unit, height: y * unit };
  };
  return [
    { name: "film", ...film },
    { name: "wide", ...fit(32, 18) },
    { name: "tall", ...fit(18, 32) },
    { name: "square", ...fit(2, 2) },
  ];
}

// Without a video encoder a picture of the words can still take any shape.
export function shapes(source: Source): readonly Shape[] {
  return source.canEncode ? source.sizes : candidates(source);
}

// The painter uploads the upright source as a texture and draws into output-sized renderbuffers.
function drawingLimits() {
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  if (!gl) return null;
  const texture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const output = Math.min(texture, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return output > 0 ? { texture, output } : null;
}

let limits: ReturnType<typeof drawingLimits>;

export async function encodingIssue(source: Source, { width, height }: Size) {
  const { frameRate } = source;
  const unsupported = `This browser cannot save H.264 at ${width} × ${height}.`;
  if (!Number.isFinite(width + height) || width < 2 || height < 2) return unsupported;
  try {
    if (limits === undefined) limits = drawingLimits();
    if (limits && source.hasVideo && Math.max(source.width, source.height) > limits.texture)
      return "This picture is too large for the graphics device. Try a smaller source video.";
    if (limits && Math.max(width, height) > limits.output)
      return `This graphics device cannot draw ${width} × ${height}. Try a smaller size.`;
    const config = videoConfig(source, { width, height });
    if (!(await canEncodeVideo("avc", { width, height, frameRate, quality: config.quality })))
      return unsupported;
    const canvas = new OffscreenCanvas(width, height);
    if (!canvas.getContext("2d")) return unsupported;
    const output = new Output({ format: new Mp4OutputFormat(), target: new NullTarget() });
    const track = new CanvasSource(canvas, config);
    output.addVideoTrack(track);
    await output.start();
    try {
      await track.add(0, 1 / frameRate);
      await output.finalize();
    } finally {
      if (output.state !== "finalized") await output.cancel();
    }
    return null;
  } catch {
    return unsupported;
  }
}

let fallback: Promise<void> | undefined;

export async function mp4Sound(audio: InputAudioTrack) {
  if ((await audio.getCodec()) === "aac") return new EncodedAudioPacketSource("aac");
  const transform = {
    sampleRate: 48000,
    numberOfChannels: Math.min(2, await audio.getNumberOfChannels()),
  };
  const quality = new Quality({ bitrate: transform.numberOfChannels * 96000 });
  if (!(await canEncodeAudio("aac", { ...transform, quality }))) {
    fallback ??= import("@mediabunny/aac-encoder").then((m) => m.registerAacEncoder());
    await fallback;
  }
  return new AudioSampleSource({ codec: "aac", quality, transform });
}

async function firstSound(audio: InputAudioTrack) {
  // Opus pre-skip can put the first packet before the first decoded sample.
  for await (const sample of new AudioSampleSink(audio).samples()) return sample;
  return null;
}

async function checkSound(audio: InputAudioTrack, sample: AudioSample) {
  const output = new Output({ format: new Mp4OutputFormat(), target: new NullTarget() });
  const dest = await mp4Sound(audio);
  output.addAudioTrack(dest);
  await output.start();
  try {
    if (dest instanceof EncodedAudioPacketSource) {
      const packet = await new EncodedPacketSink(audio).getFirstPacket();
      if (!packet) throw new Error("No AAC packet.");
      await dest.add(packet, { decoderConfig: (await audio.getDecoderConfig()) ?? undefined });
    } else {
      await dest.add(sample);
    }
    await output.finalize();
  } finally {
    if (output.state !== "finalized") await output.cancel();
  }
}

export async function openSource(file: File): Promise<Source> {
  const info: Source = {
    file,
    sizes: [],
    duration: 0,
    videoEnd: 0,
    width: 1080,
    height: 1920,
    rotation: 0,
    frameRate: 30,
    hasVideo: false,
    hasAudio: false,
    audioCodec: null,
    canDecode: false,
    canEncode: false,
    reason: null,
  };
  using input = inputFor(file);
  try {
    if (!(await input.canRead()))
      return { ...info, reason: "This file is not a supported audio or video format." };
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) return { ...info, reason: "There is no picture or sound in this file." };
    info.hasVideo = !!video;
    info.hasAudio = !!audio;
    info.audioCodec = (await audio?.getCodec()) ?? null;
    info.duration = await input.computeDuration();
    if (!Number.isFinite(info.duration) || info.duration <= 0)
      return { ...info, reason: "This file has no playable duration." };
    if (video) {
      info.videoEnd = await video.computeDuration();
      info.width = await video.getDisplayWidth();
      info.height = await video.getDisplayHeight();
      info.rotation = await video.getRotation();
      const stats = await video.computePacketStats(120);
      if (Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 0)
        info.frameRate = stats.averagePacketRate;
      if (!(await video.canDecode()))
        return { ...info, reason: "This browser cannot decode the picture in this file." };
      const frame = await new VideoSampleSink(video).getSample(await video.getFirstTimestamp());
      if (!frame) return { ...info, reason: "The first video frame could not be read." };
      frame.close();
    }
    if (audio) {
      if (!info.audioCodec || !(await audio.canDecode()))
        return { ...info, reason: "This browser cannot decode the sound in this file." };
      using sample = await firstSound(audio);
      if (!sample) return { ...info, reason: "The first audio sample could not be read." };
      try {
        await checkSound(audio, sample);
      } catch {
        return {
          ...info,
          canDecode: true,
          reason: "This browser cannot save the sound as AAC in MP4.",
        };
      }
    }
    info.canDecode = true;
    for (const shape of candidates(info)) {
      const issue = await encodingIssue(info, shape);
      if (!issue) info.sizes.push(shape);
      else if (shape.name === "film") info.reason = issue;
    }
    info.canEncode = info.sizes.length > 0;
    if (info.canEncode) info.reason = null;
    return info;
  } catch {
    return {
      ...info,
      reason: info.canDecode
        ? "This browser could not start the video encoder."
        : "The file could not be read. It may be incomplete.",
    };
  }
}
