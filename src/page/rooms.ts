export type Room = ReturnType<typeof rooms>;
export type Box = ReturnType<typeof box>;
type Layout = {
  vw: number;
  vh: number;
  aspect: number;
  phone: boolean;
  arrival: boolean;
  whole: boolean;
  lines: number;
};
// Divides the screen the way the film is divided: the picture, the reel, the talk line and the controls share all of it.
const GAP = 5;
const box = (x: number, y: number, w: number, h: number) => ({
  x: Math.round(x),
  y: Math.round(y),
  w: Math.max(0, Math.round(w)),
  h: Math.max(0, Math.round(h)),
});

/**
 * Pure. `whole` keeps every edge of the picture in sight.
 * Returns the boxes, `how` they lie, and which way each group is stacked. A `way` of null is for the screen to choose.
 */
export function rooms({ vw, vh, aspect, phone, arrival, whole, lines }: Layout) {
  if (phone) return onPhone(vw, vh, aspect, arrival, whole, lines);
  return arrival ? onArrival(vw, vh) : atWork(vw, vh, aspect);
}

function onArrival(vw: number, vh: number) {
  const reel = 20;
  if (vw / vh > 1.45) {
    const col = Math.min(440, Math.max(300, vw * 0.235)),
      x = vw - col;
    const name = vh * 0.3;
    return {
      how: "beside",
      pic: box(0, 0, x - GAP, vh - reel - GAP),
      reel: box(0, vh - reel, x - GAP, reel),
      say: box(x, 0, col, name),
      sayWay: "column",
      make: box(x, name, col, vh - name),
      way: "column",
    };
  }
  const bar = Math.min(196, Math.max(132, vh * 0.19)),
    y = vh - bar,
    name = Math.max(300, vw * 0.32);
  return {
    how: "under",
    pic: box(0, 0, vw, y - reel - 2 * GAP),
    reel: box(0, y - reel - GAP, vw, reel),
    say: box(0, y, name, bar),
    sayWay: "column",
    make: box(name, y, vw - name, bar),
    way: "row",
  };
}

function atWork(vw: number, vh: number, aspect: number) {
  const LINE = 32,
    BAR = Math.min(150, Math.max(104, vh * 0.145)),
    COLUMN = 280,
    SAY = Math.min(190, Math.max(128, vh * 0.17));
  const underH = Math.min(vh - LINE - BAR - 2 * GAP, vw / aspect),
    besideH = Math.min(vh - LINE - GAP, (vw - COLUMN - GAP) / aspect);
  if (underH >= besideH) {
    const w = underH * aspect,
      bar = Math.min(BAR * 1.4, vh - underH - LINE - 2 * GAP),
      top = (vh - underH - LINE - bar - 2 * GAP) / 2;
    const y = top + underH + GAP,
      say = Math.max(430, vw * 0.4);
    return {
      how: "under",
      pic: box((vw - w) / 2, top, w, underH),
      say: box(0, y, say, LINE),
      sayWay: "row",
      reel: box(say + GAP, y, vw - say - GAP, LINE),
      make: box(0, y + LINE + GAP, vw, bar),
      way: null,
    };
  }
  const w = besideH * aspect,
    h = besideH,
    rest = vw - w,
    top = (vh - LINE - GAP - h) / 2,
    reel = box(0, vh - LINE, vw, LINE),
    tall = vh - LINE - GAP;
  if (rest >= 2 * (COLUMN + GAP)) {
    const col = Math.min(400, rest / 2 - GAP),
      x = (vw - w) / 2;
    return {
      how: "sides",
      pic: box(x, top, w, h),
      reel,
      say: box(x - GAP - col, 0, col, SAY),
      sayAlone: box(x - GAP - col, 0, col, tall),
      sayWay: "column",
      make: box(x - GAP - col, SAY + GAP, col, tall - SAY - GAP),
      take: box(x + w + GAP, 0, col, tall),
      way: "column",
    };
  }
  const col = Math.min(460, rest - GAP),
    x = (vw - w - GAP - col) / 2;
  return {
    how: "beside",
    pic: box(x, top, w, h),
    reel,
    say: box(x + w + GAP, 0, col, SAY),
    sayWay: "column",
    make: box(x + w + GAP, SAY + GAP, col, tall - SAY - GAP),
    way: "column",
  };
}

// A tall picture keeps its lowest fifth free for the buttons of the phone apps. On a phone our own buttons may stand there too.
function onPhone(
  vw: number,
  vh: number,
  aspect: number,
  arrival: boolean,
  whole: boolean,
  lines: number,
) {
  const REEL = 14,
    SAY = 40,
    LINE = 52;
  if (arrival) {
    const bar = Math.min(300, Math.max(236, vh * 0.36)),
      y = vh - bar;
    return {
      how: "phone",
      pic: box(0, 0, vw, y - REEL - GAP),
      reel: box(0, y - REEL, vw, REEL),
      say: box(0, y + GAP, vw, bar * 0.4),
      sayWay: "column",
      make: box(0, y + bar * 0.4 + 2 * GAP, vw, bar * 0.6 - 2 * GAP),
      way: "column",
    };
  }
  const least = REEL + SAY + lines * (LINE + GAP) + GAP,
    free = aspect < 0.7 && !whole ? 0.8 : 1;
  const h = Math.min(vw / aspect, (vh - least) / free),
    w = h * aspect;
  const controls = Math.min(
      vh - h * free,
      Math.max(least, Math.min(vh - h, REEL + SAY + lines * 124)),
    ),
    y = vh - controls;
  return {
    how: "phone",
    pic: box((vw - w) / 2, Math.max(0, (y - h) / 2), w, h),
    reel: box(0, y, vw, REEL),
    say: box(0, y + REEL, vw, SAY),
    sayWay: "row",
    make: box(0, y + REEL + SAY + GAP, vw, controls - REEL - SAY - GAP),
    way: "column",
  };
}
