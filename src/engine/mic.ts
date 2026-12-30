import { pitchHz, SAMPLE_RATE } from "./voice.ts";

export type MicOptions = {
  camera?: boolean;
  signal?: AbortSignal;
  onLevel?: (level: number, hz: number | null) => void;
};

export async function startMic({ camera = false, signal, onLevel }: MicOptions = {}) {
  signal?.throwIfAborted();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
    throw new Error("Recording requires a secure page and a browser with microphone support.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: camera });
  let context: AudioContext | undefined;
  let raf = 0;
  const release = () => {
    cancelAnimationFrame(raf);
    for (const track of stream.getTracks()) track.stop();
    if (context?.state !== "closed") void context?.close();
  };
  try {
    signal?.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    const { resolve, reject, promise } = Promise.withResolvers<File>();
    // The device can disappear before the user releases the button.
    promise.catch(() => {});
    const stop = () => {
      signal?.removeEventListener("abort", cancel);
      if (recorder.state !== "inactive") recorder.stop();
      release();
      return promise;
    };
    const cancel = () => {
      reject(new DOMException("Recording was canceled.", "AbortError"));
      stop();
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    recorder.onerror = () => {
      reject(new Error("Recording stopped because the device failed."));
      stop();
    };
    recorder.onstop = () => {
      signal?.removeEventListener("abort", cancel);
      release();
      if (!parts.length) return reject(new Error("The recording was too short."));
      const type = parts[0].type || recorder.mimeType;
      const extension = type.includes("mp4") ? (camera ? "mp4" : "m4a") : "webm";
      resolve(new File(parts, `recording.${extension}`, { type }));
    };
    if (onLevel) {
      context = new AudioContext({ sampleRate: SAMPLE_RATE });
      const meter = context.createAnalyser();
      meter.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(meter);
      const frame = new Float32Array(meter.fftSize);
      const tick = () => {
        meter.getFloatTimeDomainData(frame);
        let sum = 0;
        for (const v of frame) sum += v * v;
        raf = requestAnimationFrame(tick);
        onLevel(Math.sqrt(sum / frame.length), pitchHz(frame));
      };
      await context.resume();
      signal?.throwIfAborted();
      raf = requestAnimationFrame(tick);
    }
    recorder.start(1000);
    signal?.addEventListener("abort", cancel, { once: true });
    return { stream, stop, cancel };
  } catch (error) {
    release();
    throw error;
  }
}
