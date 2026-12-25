import { createRng, nextFloat, type Rng } from "../core/rng";
import type { GameState } from "../core/state";

// Spec 3D-6, Blinking and mouth: a blink hides the eyes for 7 ticks, each beginning 120 to 300
// ticks after the last ended or the figure appeared, and a shot opens the mouth for 9 ticks.
const BLINK_TICKS = 7;
const SHORTEST = 120;
const LONGEST = 300;
const MOUTH_TICKS = 9;

// Spec 3D-6, Blinking and mouth: how a figure's face is drawn on a tick.
export interface Face {
  readonly eyesShut: boolean;
  readonly mouthOpen: boolean;
}

// Eyes open and mouth shut, as a figure is drawn without a face of its own.
export const PLAIN_FACE: Face = { eyesShut: false, mouthOpen: false };

// Spec 3D-6: a figure's face, `ticks` ticks after the tick it appeared on, with the ticks after
// it appeared on which its shots appeared, and its intervals: the first from its appearing to its
// first blink, each next from the end of a blink to the start of the next.
export function faceAt(
  ticks: number,
  shots: readonly number[],
  intervals: readonly number[],
): Face {
  let eyesShut = false;
  let start = 0;
  for (const interval of intervals) {
    start += interval;
    if (ticks < start) break;
    if (ticks < start + BLINK_TICKS) eyesShut = true;
    start += BLINK_TICKS;
  }
  const mouthOpen = shots.some((s) => s <= ticks && ticks < s + MOUTH_TICKS);
  return { eyesShut, mouthOpen };
}

// What the faces keep of a figure: the tick it appeared on, how many ticks after it its latest
// shot appeared, its intervals drawn so far, and the ticks after it on which its last drawn blink
// ends, when its next interval is drawn.
interface Figure {
  readonly appeared: number;
  readonly shots: readonly number[];
  readonly intervals: readonly number[];
  readonly drawnTo: number;
}

// Spec 3D-6: the faces of a game's Mazerats and ghosts by identity after tick `ticks`, with the
// generator for blinks only.
export interface Faces {
  readonly rng: Rng;
  readonly ticks: number;
  readonly figures: ReadonlyMap<number, Figure>;
}

// Spec 3D-6: the faces when a game or campaign level starts, with the blinks' generator seeded
// with `seed`.
export function newFaces(seed: number): Faces {
  return { rng: createRng(seed), ticks: 0, figures: new Map() };
}

// Spec 3D-6: the faces after the tick that made `state`. A figure appears on the first tick whose
// state holds its identity, and one that is gone loses its face. A state given again with no tick
// run since changes nothing.
export function stepFaces(faces: Faces, state: GameState): Faces {
  if (state.ticks === faces.ticks) return faces;
  let { rng } = faces;
  const draw = (): number => {
    let v: number;
    [v, rng] = nextFloat(rng);
    return SHORTEST + Math.floor(v * (LONGEST - SHORTEST + 1));
  };
  const now = state.ticks;
  const figures = new Map<number, Figure>();
  const keep = (id: number, fired: boolean): void => {
    const last = faces.figures.get(id) ?? {
      appeared: now,
      shots: [],
      intervals: [],
      drawnTo: 0,
    };
    let { intervals, drawnTo } = last;
    while (drawnTo <= now - last.appeared) {
      const interval = draw();
      intervals = [...intervals, interval];
      drawnTo += interval + BLINK_TICKS;
    }
    // A shot restarts the mouth's 9 ticks, so only the latest matters from now on.
    const shots = fired ? [now - last.appeared] : last.shots;
    figures.set(id, { ...last, shots, intervals, drawnTo });
  };
  for (const { id } of state.mazerats) {
    keep(id, state.mazeratsFired.includes(id));
  }
  for (const { id } of state.ghosts) keep(id, false);
  return { rng, ticks: now, figures };
}

// Spec 3D-6: the face of the figure with identity `id` after the last tick stepped.
export function faceOf(faces: Faces, id: number): Face {
  const figure = faces.figures.get(id);
  if (figure === undefined) return PLAIN_FACE;
  return faceAt(faces.ticks - figure.appeared, figure.shots, figure.intervals);
}
