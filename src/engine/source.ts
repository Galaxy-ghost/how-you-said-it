import {
  ALL_FORMATS,
  type AudioCodec,
  AudioSampleSink,
  BlobSource,
  CanvasSource,
  canEncodeVideo,
  HLS,
  Input,
  Mp4OutputFormat,
  NullTarget,
  Output,
  Quality,
  type Rotation,
  VideoSampleSink,
} from "mediabunny";

export type Source = {
  file: File;
  duration: number;
  width: number;
  height: number;
  rotation: Rotation;
  frameRate: number;
  bitrate: number;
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

export function videoConfig(source: Source) {
  return { codec: "avc", quality: new Quality({ bitrate: source.bitrate }) } as const;
}

export async function encodingIssue(source: Source) {
  const { width, height, rotation, frameRate } = source;
  if (width <= 0 || height <= 0 || width % 2 || height % 2)
    return "H.264 needs a positive, even width and height.";
  const { quality } = videoConfig(source);
  const supported = await canEncodeVideo("avc", {
    width: rotation % 180 ? height : width,
    height: rotation % 180 ? width : height,
    frameRate,
    quality,
  });
  if (!supported) return `This browser cannot save H.264 at ${width} × ${height}.`;
  const canvas = new OffscreenCanvas(
    rotation % 180 ? height : width,
    rotation % 180 ? width : height,
  );
  if (!canvas.getContext("2d")) return "The browser cannot draw a picture this large.";
  const output = new Output({ format: new Mp4OutputFormat(), target: new NullTarget() });
  const track = new CanvasSource(canvas, videoConfig(source));
  output.addVideoTrack(track, { rotation });
  try {
    await output.start();
    await track.add(0, 1 / frameRate);
    await output.finalize();
    return null;
  } catch {
    await output.cancel();
    return "The browser could not encode a test frame at this size.";
  }
}

export async function openSource(file: File): Promise<Source> {
  const info: Source = {
    file,
    duration: 0,
    width: 1080,
    height: 1920,
    rotation: 0,
    frameRate: 30,
    bitrate: 8000000,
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
      info.width = await video.getDisplayWidth();
      info.height = await video.getDisplayHeight();
      info.rotation = await video.getRotation();
      const stats = await video.computePacketStats(120);
      if (Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 0)
        info.frameRate = stats.averagePacketRate;
      const bitrate = (await video.getAverageBitrate()) ?? stats.averageBitrate;
      if (Number.isFinite(bitrate))
        info.bitrate = Math.ceil(
          Math.max(500000, bitrate * 1.5, info.width * info.height * info.frameRate * 0.15),
        );
      if (!(await video.canDecode()))
        return { ...info, reason: "This browser cannot decode the picture in this file." };
      const frame = await new VideoSampleSink(video).getSample(await video.getFirstTimestamp());
      if (!frame) return { ...info, reason: "The first video frame could not be read." };
      frame.close();
    }
    if (audio) {
      if (!info.audioCodec || !(await audio.canDecode()))
        return { ...info, reason: "This browser cannot decode the sound in this file." };
      const sample = await new AudioSampleSink(audio).getSample(await audio.getFirstTimestamp());
      if (!sample) return { ...info, reason: "The first audio sample could not be read." };
      sample.close();
    }
    info.canDecode = true;
    info.reason = await encodingIssue(info);
    info.canEncode = !info.reason;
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
