import { CAMPAIGN_LEVELS, levelSkill, type LevelStats } from "./core/campaign";
import type { GameState } from "./core/state";

// Spec 3.4: Space and Enter act on the level and celebration screens from 500 ms on.
const KEYS_MS = 500;

// Spec 3.4, Intro: the first row's start on each screen, the time from one row's start to the
// next one's, and how long a row takes to fade in.
const FIRST_ROW_MS = { level: 200, celebration: 1750 };
const ROW_STEP_MS = 150;
const ROW_FADE_MS = 250;

// Spec 3.4: a screen's lines above its statistic rows, and each row's label and value.
export interface StatisticsText {
  headings: string[];
  rows: [label: string, value: string][];
}

// Spec 3D-5 and 3 (Won and game over): the panel's lines for the game `state`, won or over, with
// `best` the best score stored before it. At a campaign's game over, `level` is the number of the
// level it ended on (2.11).
export function panelLines(
  state: GameState,
  best: number,
  level?: number,
): string[] {
  const { cleared, score, skill } = state;
  return [
    cleared ? "You won" : "Game over",
    `Score: ${score}`,
    `Best: ${Math.max(score, best)}`,
    ...(score > best ? ["New best!"] : []),
    ...(level === undefined
      ? ["Enter or R to play again, Esc for the start screen"]
      : [
          `Campaign level ${skill} (${level} of ${CAMPAIGN_LEVELS})`,
          "Enter or R for a new campaign, Esc for the start screen",
        ]),
  ];
}

// Spec 2.8 and 3.4: what a press of `key` does `ms` after the screen's time 0: the next game or
// campaign level, the splash, or nothing.
export function screenKey(
  screen: "panel" | "level" | "celebration",
  key: string,
  ms: number,
): "play" | "splash" | undefined {
  if (key === "Escape") return "splash";
  if (screen === "panel") {
    return key === "Enter" || key.toLowerCase() === "r" ? "play" : undefined;
  }
  if (ms < KEYS_MS || (key !== " " && key !== "Enter")) return undefined;
  return screen === "level" ? "play" : "splash";
}

// Spec 3.4, Statistic rows: the rows both screens have, from "Enemies killed" to "Shots fired".
function statisticRows(stats: LevelStats): StatisticsText["rows"] {
  const minutes = Math.floor(stats.seconds / 60);
  const seconds = String(stats.seconds % 60).padStart(2, "0");
  return [
    ["Enemies killed", String(stats.enemiesKilled)],
    ["Nests destroyed", String(stats.nestsDestroyed)],
    ["Time", `${minutes}:${seconds}`],
    ["Shots fired", String(stats.shotsFired)],
  ];
}

// Spec 3.4, Level screen: its text after level number `level`, with the level's statistics and
// the campaign score `total`.
export function levelText(
  level: number,
  stats: LevelStats,
  total: number,
): StatisticsText {
  return {
    headings: [
      `LEVEL ${levelSkill(level)} CLEARED`,
      `LEVEL ${level} OF ${CAMPAIGN_LEVELS}`,
    ],
    rows: [
      ...statisticRows(stats),
      ["Level points", String(stats.points)],
      ["Total points", String(total)],
    ],
  };
}

// Spec 3.4, Celebration screen: its text with the campaign's totals, and whether it shows "New
// best!", with `best` the best campaign score stored before the campaign.
export function celebrationText(
  totals: LevelStats,
  best: number,
): StatisticsText & { newBest: boolean } {
  return {
    headings: ["CAMPAIGN COMPLETE"],
    rows: [
      ["Levels cleared", String(CAMPAIGN_LEVELS)],
      ...statisticRows(totals),
      ["Total points", String(totals.points)],
    ],
    newBest: totals.points > best,
  };
}

// Spec 3.4, Intro: the opacity of row `k`, from 0 at the top, `ms` after the screen's time 0. On
// the celebration screen "New best!" is row 6.
export function rowOpacity(
  screen: "level" | "celebration",
  k: number,
  ms: number,
): number {
  const start = FIRST_ROW_MS[screen] + ROW_STEP_MS * k;
  return Math.min(1, Math.max(0, (ms - start) / ROW_FADE_MS));
}

// Spec 3 (High score) and 2.11: the best score in a stored value, 0 with nothing stored or a
// value that is not a whole number.
export function bestFrom(stored: string | null): number {
  return /^\d+$/.test(stored ?? "") ? Number(stored) : 0;
}
