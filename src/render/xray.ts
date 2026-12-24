import * as THREE from "three";

// Spec 3D-10, Look: wall surfaces fade between opaque and 0.25, a whole fade taking 200 ms.
const SEE_THROUGH = 0.25;
const FADE_MS = 200;

// Spec 3D-10, Through walls: figures drawn on top of the walls at opacity 0.6.
const THROUGH_OPACITY = 0.6;

// Spec 3D-10, Meter: its height in pixels, the energy below which it turns grey, and its colours.
const METER_HEIGHT = 8;
const METER_LOW = 0.1;
const METER_FILL = "#35e0ff";
const METER_LOW_FILL = "#6b7a8f";
const METER_BACKGROUND = "#0b0e17";
const METER_BORDER = "#3a5bd9";

// Spec 3D-10, Look: the wall surfaces' opacity `elapsedMs` of frame time after it was `opacity`,
// moving linearly toward 0.25 while X-ray is on and toward 1 while it is off.
export function fadeWalls(
  opacity: number,
  on: boolean,
  elapsedMs: number,
): number {
  const change = ((1 - SEE_THROUGH) * elapsedMs) / FADE_MS;
  return on
    ? Math.max(SEE_THROUGH, opacity - change)
    : Math.min(1, opacity + change);
}

// Spec 3D-10, Meter: the bar under a radar `width` pixels across for X-ray energy `energy`, its
// size and filled width in pixels and its colours.
export function xrayMeter(
  energy: number,
  width: number,
): {
  width: number;
  height: number;
  filled: number;
  fill: string;
  background: string;
  border: string;
} {
  return {
    width,
    height: METER_HEIGHT,
    filled: energy * width,
    fill: energy < METER_LOW ? METER_LOW_FILL : METER_FILL,
    background: METER_BACKGROUND,
    border: METER_BORDER,
  };
}

// Spec 3D-10, Through walls: a copy of a figure's model, unlit in its own colours at opacity 0.6,
// not depth-tested and drawn after the walls, so that it shows on top of them.
export function throughWalls(model: THREE.Object3D): THREE.Object3D {
  const copy = model.clone();
  copy.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    const { color } = part.material as THREE.MeshLambertMaterial;
    part.material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: THROUGH_OPACITY,
      depthTest: false,
    });
    part.renderOrder = 1;
  });
  return copy;
}
