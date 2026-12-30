/** Seconds from the start of the take. */
export type Seconds = number;

/** Points sampled evenly across a word, for the shape inside it. */
export const SAMPLES_PER_WORD = 12;

/** Loudness readings per second over the whole take. */
export const ENVELOPE_HZ = 100;

/** A word as the speech model heard it. */
export type HeardWord = {
  text: string;
  start: Seconds;
  end: Seconds;
};

/** A word with everything the type needs to know about how it was said. */
export type Word = {
  id: number;
  /** What is shown. */
  text: string;
  /** What the model heard. Corrections are matched against this. */
  heard: string;
  start: Seconds;
  end: Seconds;
  /** How hard the word was said compared with the rest of the take, 0 to 1. */
  force: number;
  /** What the user's hand added, -1 to 1. */
  push: number;
  /** Loudness across the word, 0 to 1, SAMPLES_PER_WORD values. */
  loud: number[];
  /** Semitones above or below the take's median pitch, null where there is no pitch. */
  pitch: (number | null)[];
};

/** Everything one recording says, and how. Painters read only this. */
export type Take = {
  duration: Seconds;
  words: Word[];
  /** Loudness 0 to 1 at ENVELOPE_HZ. */
  envelope: Float32Array;
  /** Median pitch in Hz, null when nothing was voiced. */
  medianHz: number | null;
};

export type Cutout = { width: number; height: number; alpha: Uint8Array };

/** Where people are in the upright film. Fills up as frames are read. */
export type People = {
  cols: number;
  rows: number;
  fps: number;
  frames: number;
  /** Person coverage from 0 to 255, in frame, row, column order. */
  cover: Uint8Array;
  /** Index of the first frame of each shot. */
  cuts: number[];
  frameAt(t: Seconds): number;
  timeAt(frame: number): Seconds;
  cutout(t: Seconds): Cutout | null;
};

/** Draws one instant. The same arguments always give the same picture. */
export type Painter = {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  resize(width: number, height: number): void;
  draw(
    t: Seconds,
    frame: CanvasImageSource | VideoFrame | null,
    take: Take,
    people: People | null,
  ): void;
  destroy(): void;
};
