import { describe, expect, it } from "vitest";
import type { LevelStats } from "../../src/core/campaign";
import { createGame, type GameState } from "../../src/core/state";
// Namespace import, so that a missing export fails these tests one by one.
import * as screens from "../../src/screens";

// Spec 3D-5 (Won and game-over panels, Level and celebration screens), 3 (Screens: Won and game
// over, High score), 3.4, 2.8, 2.11 and 3D-12.1 WP 17: what the game flow's screens
// say, which keys they take and when their rows show, from pure functions. Which screen shows,
// and what is stored, belong to the page (2.11), and are tested in tests/e2e/gameflow.spec.ts.
//
// In `src/screens.ts`:
//
// - `panelLines(state, best, level?)`: the lines of the panel of the game `state`, won or over.
//   `best` is the best score stored before this game (0 with none): the skill level's, or in a
//   campaign the best campaign score. `level` is the campaign level's number, 1 to 78, at a
//   campaign's game over, and undefined outside a campaign. The spec gives a campaign's lines
//   word for word; for the others it gives "You won", "Game over" and "New best!", so the rest
//   of their wording is free here.
// - `screenKey(screen, key, ms)`: what the press of `key` (`KeyboardEvent.key`) does on `screen`,
//   "panel" (won or game over), "level" or "celebration", `ms` milliseconds of frame time after
//   the screen's time 0: "play" (a new game at the same skill level, a new campaign at A1 after
//   a campaign's game over, or the campaign's next level), "splash", or undefined for nothing.
//   The page leaves out auto-repeat.
// - `levelText(level, stats, total)`: the level screen after level number `level` with the
//   statistics `stats` and the campaign score `total`, and `celebrationText(totals, best)`: the
//   celebration screen with the campaign's totals, `best` being the best campaign score stored
//   before the campaign. Both give `{ headings, rows }`: the lines above the rows, and each row as
//   `[label, value]`, from the top. The celebration screen's has `newBest` too, whether "New
//   best!" is shown.
// - `rowOpacity(screen, k, ms)`: the opacity of row k, from 0, of the "level" or "celebration"
//   screen at `ms`; k = 6 on the celebration screen is "New best!".
// - `bestFrom(stored)`: the best score in a stored value, or in null when nothing is stored.

const STATS: LevelStats = {
  enemiesKilled: 12,
  nestsDestroyed: 5,
  seconds: 245,
  shotsFired: 187,
  points: 1895,
};

function ended(end: Partial<GameState>, skill = "C5"): GameState {
  return { ...createGame(1, skill), ...end };
}

const won = (score: number): GameState => ended({ cleared: true, score });
const over = (score: number, skill?: string): GameState =>
  ended({ gameOver: true, lives: 0, score }, skill);

describe("3D-5 Won and game-over panels: the lines outside a campaign (3)", () => {
  it.each([
    ["You won", won(2345)],
    ["Game over", over(2345)],
  ])("begins with %j, then the score and the best score", (first, state) => {
    const lines = screens.panelLines(state, 3000);
    expect(lines[0]).toBe(first);
    expect(lines.join("\n")).toMatch(
      /score\D*(?<!\d)2345(?!\d)[^]*best\D*(?<!\d)3000(?!\d)/i,
    );
  });

  it.each([won(2345), over(2345)])(
    "shows this game's score as the best, and New best!, when it is strictly higher",
    (state) => {
      const lines = screens.panelLines(state, 2344);
      expect(lines.join("\n")).toMatch(
        /score\D*2345(?!\d)[^]*best\D*2345(?!\d)[^]*New best!/i,
      );
      expect(lines).toContain("New best!");
      expect(lines.join("\n")).not.toContain("2344");
    },
  );

  it.each([
    ["equal to the best", 2345, 2345],
    ["below the best", 2345, 2346],
    ["0 with no best stored", 0, 0],
  ])("shows no New best! for a score %s", (_name, score, best) => {
    for (const state of [won(score), over(score)]) {
      const text = screens.panelLines(state, best).join("\n");
      expect(text).not.toMatch(/new best/i);
      expect(text).toMatch(new RegExp(`best\\D*${best}(?!\\d)`, "i"));
    }
  });

  it("ends with its keys, Enter or R and Esc", () => {
    for (const state of [won(10), over(10)]) {
      const last = screens.panelLines(state, 0).at(-1);
      expect(last).toMatch(/\bEnter\b.*\bR\b.*\bEsc\b/);
      expect(last).not.toMatch(/campaign/i);
    }
  });
});

describe("3D-5 Won and game-over panels: a campaign's game over (3, 2.11)", () => {
  const KEYS = "Enter or R for a new campaign, Esc for the start screen";

  it("has the lines of 3, in order, with a new best", () => {
    expect(screens.panelLines(over(14250), 9000, 8)).toEqual([
      "Game over",
      "Score: 14250",
      "Best: 14250",
      "New best!",
      "Campaign level C5 (8 of 78)",
      KEYS,
    ]);
  });

  it.each([14250, 20000])(
    "has no New best! when the best before was %s",
    (best) => {
      expect(screens.panelLines(over(14250), best, 8)).toEqual([
        "Game over",
        "Score: 14250",
        `Best: ${best}`,
        "Campaign level C5 (8 of 78)",
        KEYS,
      ]);
    },
  );

  it("names the first and the last level", () => {
    expect(screens.panelLines(over(0, "A1"), 0, 1)).toContain(
      "Campaign level A1 (1 of 78)",
    );
    expect(screens.panelLines(over(0, "Z9"), 0, 78)).toContain(
      "Campaign level Z9 (78 of 78)",
    );
  });
});

describe("3D-5 Won and game-over panels: keys (2.8)", () => {
  it.each(["Enter", "r", "R"])("%s plays again, at any time", (key) => {
    expect(screens.screenKey("panel", key, 0)).toBe("play");
    expect(screens.screenKey("panel", key, 60_000)).toBe("play");
  });

  it("Esc goes to the splash, at any time", () => {
    expect(screens.screenKey("panel", "Escape", 0)).toBe("splash");
    expect(screens.screenKey("panel", "Escape", 60_000)).toBe("splash");
  });

  it.each([" ", "p", "q", "Q", "a", "5", "ArrowUp", "Shift"])(
    "%j does nothing",
    (key) => {
      expect(screens.screenKey("panel", key, 1000)).toBeUndefined();
    },
  );
});

describe("3D-5 Level and celebration screens: keys (3.4)", () => {
  it.each([
    ["level", " ", "play"],
    ["level", "Enter", "play"],
    ["celebration", " ", "splash"],
    ["celebration", "Enter", "splash"],
  ] as const)(
    "on the %s screen %j does nothing before 500 ms, and from then on goes to: %s",
    (screen, key, action) => {
      for (const ms of [0, 250, 499]) {
        expect(screens.screenKey(screen, key, ms), `${ms} ms`).toBeUndefined();
      }
      for (const ms of [500, 501, 60_000]) {
        expect(screens.screenKey(screen, key, ms), `${ms} ms`).toBe(action);
      }
    },
  );

  // 3.4 holds back only Space and Enter.
  it.each(["level", "celebration"] as const)(
    "on the %s screen Esc goes to the splash at any time",
    (screen) => {
      for (const ms of [0, 499, 500, 60_000]) {
        expect(screens.screenKey(screen, "Escape", ms), `${ms} ms`).toBe(
          "splash",
        );
      }
    },
  );

  it.each(["r", "R", "p", "q", "a", "5", "ArrowRight", "Shift"])(
    "%s does nothing on either",
    (key) => {
      expect(screens.screenKey("level", key, 1000)).toBeUndefined();
      expect(screens.screenKey("celebration", key, 1000)).toBeUndefined();
    },
  );
});

describe("3D-5 Level screen: its text (3.4)", () => {
  it("names the level cleared, and its number of 78", () => {
    expect(screens.levelText(8, STATS, 14250).headings).toEqual([
      "LEVEL C5 CLEARED",
      "LEVEL 8 OF 78",
    ]);
    expect(screens.levelText(1, STATS, 1895).headings).toEqual([
      "LEVEL A1 CLEARED",
      "LEVEL 1 OF 78",
    ]);
    expect(screens.levelText(77, STATS, 1895).headings).toEqual([
      "LEVEL Z5 CLEARED",
      "LEVEL 77 OF 78",
    ]);
  });

  it("has the level's statistics and the campaign score, in order", () => {
    expect(screens.levelText(8, STATS, 14250).rows).toEqual([
      ["Enemies killed", "12"],
      ["Nests destroyed", "5"],
      ["Time", "4:05"],
      ["Shots fired", "187"],
      ["Level points", "1895"],
      ["Total points", "14250"],
    ]);
  });

  it.each([
    [0, "0:00"],
    [9, "0:09"],
    [59, "0:59"],
    [60, "1:00"],
    [245, "4:05"],
    [3600, "60:00"],
    [7880, "131:20"],
  ])("shows %s seconds as %s", (seconds, shown) => {
    const { rows } = screens.levelText(8, { ...STATS, seconds }, 0);
    expect(rows[2]).toEqual(["Time", shown]);
  });

  it("writes large numbers in plain digits", () => {
    const { rows } = screens.levelText(
      70,
      { ...STATS, shotsFired: 12345 },
      1234567,
    );
    expect(rows[3]).toEqual(["Shots fired", "12345"]);
    expect(rows[5]).toEqual(["Total points", "1234567"]);
  });
});

describe("3D-5 Celebration screen: its text (3.4)", () => {
  const TOTALS: LevelStats = {
    enemiesKilled: 2310,
    nestsDestroyed: 416,
    seconds: 7880,
    shotsFired: 15021,
    points: 171300,
  };

  it("has its heading and the campaign's totals, in order", () => {
    const { headings, rows } = screens.celebrationText(TOTALS, 0);
    expect(headings).toEqual(["CAMPAIGN COMPLETE"]);
    expect(rows).toEqual([
      ["Levels cleared", "78"],
      ["Enemies killed", "2310"],
      ["Nests destroyed", "416"],
      ["Time", "131:20"],
      ["Shots fired", "15021"],
      ["Total points", "171300"],
    ]);
  });

  it("has New best! only for a score strictly higher than the best before", () => {
    expect(screens.celebrationText(TOTALS, 0).newBest).toBe(true);
    expect(screens.celebrationText(TOTALS, 171299).newBest).toBe(true);
    expect(screens.celebrationText(TOTALS, 171300).newBest).toBe(false);
    expect(screens.celebrationText(TOTALS, 171301).newBest).toBe(false);
  });
});

describe("3D-5 Level and celebration screens: the rows' fade (3.4, Intro)", () => {
  it.each([
    ["level", 200, 6],
    ["celebration", 1750, 7],
  ] as const)(
    "on the %s screen row k fades in linearly over 250 ms from %s + 150·k ms",
    (screen, first, rows) => {
      for (let k = 0; k < rows; k++) {
        const start = first + 150 * k;
        for (const [ms, opacity] of [
          [0, 0],
          [start, 0],
          [start + 62.5, 0.25],
          [start + 125, 0.5],
          [start + 200, 0.8],
          [start + 250, 1],
          [start + 60_000, 1],
        ]) {
          expect(
            screens.rowOpacity(screen, k, ms),
            `row ${k} at ${ms} ms`,
          ).toBeCloseTo(opacity, 9);
        }
      }
    },
  );
});

describe("3 High score / 2.11 Best campaign score: the stored value", () => {
  it.each([
    ["0", 0],
    ["10", 10],
    ["148200", 148200],
  ])("reads %j as %s", (stored, best) => {
    expect(screens.bestFrom(stored)).toBe(best);
  });

  it.each([null, "", "abc", "12.5", "12abc", "NaN", "Infinity"])(
    "is 0 for %j",
    (stored) => {
      expect(screens.bestFrom(stored)).toBe(0);
    },
  );
});
