import { CAMPAIGN_LEVELS } from "../core/campaign";
import type { GameState } from "../core/state";

// Spec 3D-7, Death flash: the band's depth in px, the part of its edge it covers, and its
// opacity at the start and how long it takes to fade.
const BAND_DEPTH = 24;
const BAND_SHARE = 0.25;
const FLASH_OPACITY = 0.8;
const FLASH_MS = 600;

// Spec 3D-7 and 3 (HUD): the status line of `state`: score, lives, skill level, nests left and
// enemies left (Mazerats and ghosts). In a campaign, at its level number `level`, the skill level
// is followed by the level's number and the number of levels (2.11).
export function hudText(state: GameState, level?: number): string {
  const skill =
    level === undefined
      ? state.skill
      : `${state.skill} ${level}/${CAMPAIGN_LEVELS}`;
  const enemies = state.mazerats.length + state.ghosts.length;
  return [
    `Score ${state.score}`,
    `Lives ${state.lives}`,
    `Skill ${skill}`,
    `Nests ${state.nests.length}`,
    `Enemies ${enemies}`,
  ].join("   ");
}

// Spec 3D-7, Crosshair, When: whether the crosshair shows in a frame that draws `state`, with the
// game `paused` or not and the camera in first person or not.
export function crosshairShown(
  state: GameState,
  paused: boolean,
  firstPerson: boolean,
): boolean {
  return (
    !paused &&
    !state.cleared &&
    !state.gameOver &&
    state.respawn === 0 &&
    firstPerson
  );
}

// Spec 3D-7, Direction: the angle of the death flash for the last death in `state`, in degrees
// from the Vermazer's heading, 0 ahead and clockwise, or undefined before the first death. It goes
// from the Vermazer's centre to the killer's the short way round the maze, or for a wall along
// the move that touched it.
export function flashAngle(state: GameState): number | undefined {
  const { death, maze, vermazer } = state;
  if (death === undefined) return undefined;
  const short = (d: number, size: number): number =>
    d - size * Math.round(d / size);
  const { x, y } =
    death.cause === "wall"
      ? death.direction
      : {
          x: short(death.centre.x - (vermazer.x + 2), maze.width),
          y: short(death.centre.y - (vermazer.y + 2), maze.height),
        };
  const bearing = (Math.atan2(y, x) * 180) / Math.PI;
  return (((bearing - vermazer.heading) % 360) + 360) % 360;
}

// Spec 3D-7, Place: the band, in px from the top-left corner of a `width` x `height` screen, on
// the edge that a ray from the screen's centre at `angle` (0 up, clockwise) meets, centred where
// it meets it, a quarter of that edge long and shifted along it to stay on it.
export function flashBand(
  angle: number,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  const a = (angle * Math.PI) / 180;
  const [dx, dy] = [Math.sin(a), -Math.cos(a)];
  const toSide = width / 2 / Math.abs(dx);
  const toTopOrBottom = height / 2 / Math.abs(dy);
  const t = Math.min(toSide, toTopOrBottom);
  const along = (centre: number, edge: number): number => {
    const length = BAND_SHARE * edge;
    return Math.min(Math.max(centre - length / 2, 0), edge - length);
  };
  if (toSide < toTopOrBottom) {
    return {
      x: dx > 0 ? width - BAND_DEPTH : 0,
      y: along(height / 2 + t * dy, height),
      width: BAND_DEPTH,
      height: BAND_SHARE * height,
    };
  }
  return {
    x: along(width / 2 + t * dx, width),
    y: dy > 0 ? height - BAND_DEPTH : 0,
    width: BAND_SHARE * width,
    height: BAND_DEPTH,
  };
}

// Spec 3D-7, Time: the band's opacity `ms` of frame time after it began.
export function flashOpacity(ms: number): number {
  return ms >= FLASH_MS ? 0 : FLASH_OPACITY * (1 - ms / FLASH_MS);
}
