import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Spec 5.5 (Versioning), 3D-11 (Versions: the last work package of each milestone sets its
// version, M1 0.2.0, M2 0.3.0, M3 0.4.0, M3b 0.5.0, M4 1.0.0, M5 1.1.0), 3D-12 (M1 – Walkable maze
// (0.2.0), M2 – Creatures and shooting (0.3.0), M3 – Radar and X-ray (0.4.0), M3b – Look and feel
// (0.5.0), M4 – Game flow, sound and campaign (1.0.0), M5 – Aiming and hints (1.1.0)) and 3D-12.1
// WP 10, WP 13, WP 15, WP 15e, WP 15f, WP 18 and WP 20: version 1.1.0 in `package.json` and its
// `CHANGELOG.md` section, before the 1.0.0 section of M4, and the README's status line.
// 6.3 rule 2, WP 15e: these tests checked version 0.4.0 as the newest (WP 15).
// 6.3 rule 2, WP 15f: the 0.5.0 section test checked sphere heads (WP 15b); from WP 15f the
// section names square, angry heads that blink and open their mouths, the slower death view, and
// WP 16's HUD, death flash and maze guide (3D-11, Versions: WP 15f adds to its section; 3D-14,
// Dec 25, 2026).
// 6.3 rule 2, WP 18: these tests checked version 0.5.0 as the newest, also in the README's status
// (WP 15f). They keep checking the 0.5.0 section's contents, after the 1.0.0 section.
// 6.3 rule 2, WP 20: these tests checked version 1.0.0 as the newest (WP 18). They keep checking
// the 1.0.0 section's contents, after the 1.1.0 section.
//
// A section of `CHANGELOG.md` begins with a line "## X.Y.Z" followed by anything (such as
// "– unreleased – Skeleton"), and runs to the next "## " line. The newest version comes first.

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};
const changelog = readFileSync("CHANGELOG.md", "utf8");
const readme = readFileSync("README.md", "utf8");

// The README's status: the paragraph that begins "> Status:".
function status(): string {
  return /^> Status:.*$/m.exec(readme)?.[0] ?? "";
}

// The status's sentence that names the guide's strip on the floor.
function guideSentence(): string {
  return (
    status()
      .split(/(?<=\.)\s/)
      .find((s) => /\bstrip\b/i.test(s)) ?? ""
  );
}

// Spec 3D-7, Maze guide: where the guide is, every letter at digits 1 to 5.
const EVERY_LETTER = /\b(?:every|any|all|each)(?: the)? letters?\b|\bA to Z\b/i;
const DIGITS = /\bdigits? 1(?: to |-|–)5\b/i;

// The sections of the changelog, in order: each its heading line and its body.
function sections(): { heading: string; body: string }[] {
  const parts = changelog.split(/^(?=## )/m).filter((p) => p.startsWith("## "));
  return parts.map((part) => {
    const [heading, ...rest] = part.split("\n");
    return { heading, body: rest.join("\n") };
  });
}

function headingOf(version: string): RegExp {
  return new RegExp(`^## ${version.replaceAll(".", "\\.")}(\\s|$)`);
}

// The section for `version`, or an empty one when there is none.
function section(version: string): { heading: string; body: string } {
  return (
    sections().find((s) => headingOf(version).test(s.heading)) ?? {
      heading: "",
      body: "",
    }
  );
}

function indexOf(version: string): number {
  return sections().findIndex((s) => headingOf(version).test(s.heading));
}

describe("3D-11 Versions: M5 sets version 1.1.0", () => {
  it("is 1.1.0 in package.json", () => {
    expect(pkg.version).toBe("1.1.0");
  });
});

describe("5.5 Versioning: the CHANGELOG.md section for 1.1.0", () => {
  it("is the first section", () => {
    const [first] = sections();
    expect(first?.heading).toMatch(headingOf("1.1.0"));
  });

  it("is there once", () => {
    const found = sections().filter((s) => headingOf("1.1.0").test(s.heading));
    expect(found).toHaveLength(1);
  });

  it("names the milestone, M5 – Aiming and hints (3D-12)", () => {
    const { heading, body } = section("1.1.0");
    expect(`${heading}\n${body}`).toMatch(/M5|Aiming and hints/i);
  });

  it("lists the muffled laser and the crosshair (WP 19)", () => {
    const { body } = section("1.1.0");
    expect(body).toMatch(/^- \S/m);
    expect(body).toMatch(/muffled/i);
    expect(body).toMatch(/laser/i);
    expect(body).toMatch(/crosshair/i);
  });

  it("lists the guide's changes: the arrow, every letter at digits 1 to 5, and the lead to the last Mazerats and ghosts (WP 20)", () => {
    const { body } = section("1.1.0");
    expect(body).toMatch(/guide/i);
    expect(body).toMatch(/arrow/i);
    expect(body).toMatch(EVERY_LETTER);
    expect(body).toMatch(DIGITS);
    expect(body).toMatch(/Mazerat/i);
    expect(body).toMatch(/ghost/i);
  });
});

describe("5.5 Versioning: the CHANGELOG.md section for 1.0.0", () => {
  it("is there once, right after 1.1.0", () => {
    const found = sections().filter((s) => headingOf("1.0.0").test(s.heading));
    expect(found).toHaveLength(1);
    expect(indexOf("1.1.0")).toBeGreaterThanOrEqual(0);
    expect(indexOf("1.0.0")).toBe(indexOf("1.1.0") + 1);
  });

  it("names the milestone, M4 – Game flow, sound and campaign (3D-12)", () => {
    const { heading, body } = section("1.0.0");
    expect(`${heading}\n${body}`).toMatch(/M4|Game flow/i);
  });

  // Spec 3D-12, M4: its HUD, death flash and maze guide shipped in 0.5.0 (3D-14, Dec 25, 2026).
  it("lists what changed: the sounds and mute (WP 18), and the end screens, high scores and campaign (WP 17)", () => {
    const { body } = section("1.0.0");
    expect(body).toMatch(/^- \S/m);
    expect(body).toMatch(/sound/i);
    expect(body).toMatch(/mute/i);
    expect(body).toMatch(/campaign/i);
    expect(body).toMatch(/score/i);
  });
});

describe("3D-12.1 WP 20: the README's status", () => {
  it("names version 1.1.0 and M5", () => {
    expect(status()).toMatch(/\b1\.1\.0\b/);
    expect(status()).toMatch(/\bM5\b/);
  });

  it("names the muffled laser and the crosshair", () => {
    expect(status()).toMatch(/muffled/i);
    expect(status()).toMatch(/laser/i);
    expect(status()).toMatch(/crosshair/i);
  });

  it("names the guide's strip and arrow at every letter at digits 1 to 5, and no longer the letters A to E", () => {
    // In one sentence, as the arrow keys and the letters that set the skill level are others'.
    const guide = guideSentence();
    expect(guide).toMatch(/\barrow\b(?! keys)/i);
    expect(guide).toMatch(EVERY_LETTER);
    expect(guide).toMatch(DIGITS);
    expect(status()).not.toMatch(/\bA(?: to |-|–)E\b/);
  });

  it("says that the guide leads to the last Mazerats and ghosts", () => {
    // From the strip on, as the same sentence may name other things' Mazerats and ghosts before.
    const [, after = ""] = /\bstrip\b(.*)/i.exec(guideSentence()) ?? [];
    expect(after).toMatch(/\blast\b|\bleft\b/i);
    expect(after).toMatch(/Mazerat/i);
    expect(after).toMatch(/ghost/i);
  });
});

describe("5.5 Versioning: the CHANGELOG.md section for 0.5.0", () => {
  it("is there once, right after 1.0.0", () => {
    const found = sections().filter((s) => headingOf("0.5.0").test(s.heading));
    expect(found).toHaveLength(1);
    expect(indexOf("1.0.0")).toBeGreaterThanOrEqual(0);
    expect(indexOf("0.5.0")).toBe(indexOf("1.0.0") + 1);
  });

  it("names the milestone, M3b – Look and feel (3D-12)", () => {
    const { heading, body } = section("0.5.0");
    expect(`${heading}\n${body}`).toMatch(/M3b|Look and feel/i);
  });

  it("lists what changed, the floor grid and the stars among it (WP 15e)", () => {
    const { body } = section("0.5.0");
    expect(body).toMatch(/^- \S/m);
    expect(body).toMatch(/grid/i);
    expect(body).toMatch(/star/i);
  });

  // Spec 3D-12, M3b: spiked shots, glowing plasma wall blasts and Mazerat explosions, and the
  // death and respawn view, from WP 15b, 15c and 15d.
  it("lists the rest of M3b: spiked shots, plasma, and the death and respawn view", () => {
    const { body } = section("0.5.0");
    expect(body).toMatch(/spike/i);
    expect(body).toMatch(/plasma|glow/i);
    expect(body).toMatch(/death|respawn/i);
  });

  // Spec 3D-12.1 WP 15f and 3D-14 (Dec 25, 2026): the head of 3 in place of WP 15b's sphere head.
  it("names the Mazerats' and ghosts' square, angry heads that blink and open their mouths, and not sphere heads (WP 15f)", () => {
    const { body } = section("0.5.0");
    expect(body).toMatch(/square/i);
    expect(body).toMatch(/angry/i);
    expect(body).toMatch(/blink/i);
    expect(body).toMatch(/mouth/i);
    expect(body).not.toMatch(/sphere[- ]head/i);
    expect(body).not.toMatch(/round sphere/i);
  });

  it("names the slower death and respawn view (WP 15f)", () => {
    const { body } = section("0.5.0");
    expect(body).toMatch(/slow|twice/i);
  });

  // Spec 3D-12.1 WP 15f: WP 16, from M4, ships in 0.5.0 too (3D-14, Dec 25, 2026).
  it("also lists WP 16's HUD, death flash and maze guide (WP 15f)", () => {
    const { body } = section("0.5.0");
    expect(body).toMatch(/HUD|status line/i);
    expect(body).toMatch(/flash/i);
    expect(body).toMatch(/guide/i);
  });
});

describe("3D-12.1 WP 15f: the README's status", () => {
  it("is there, and the version it names, if any, is package.json's", () => {
    expect(status()).not.toBe("");
    const [named] = /\d+\.\d+\.\d+/.exec(status()) ?? [];
    if (named !== undefined) expect(named).toBe(pkg.version);
  });

  it("says square, angry heads that blink and open their mouths, and not sphere heads", () => {
    expect(status()).toMatch(/square/i);
    expect(status()).toMatch(/angry/i);
    expect(status()).toMatch(/blink/i);
    expect(status()).toMatch(/mouth/i);
    expect(status()).not.toMatch(/sphere[- ]head/i);
  });

  it("says the death and respawn view is slower", () => {
    expect(status()).toMatch(/slow/i);
  });
});

describe("5.5 Versioning: the earlier CHANGELOG.md sections stay after it", () => {
  it("keeps the 0.4.0 section of M3 – Radar and X-ray, once, right after 0.5.0", () => {
    const found = sections().filter((s) => headingOf("0.4.0").test(s.heading));
    expect(found).toHaveLength(1);
    expect(indexOf("0.5.0")).toBeGreaterThanOrEqual(0);
    expect(indexOf("0.4.0")).toBe(indexOf("0.5.0") + 1);
    const { heading, body } = section("0.4.0");
    expect(`${heading}\n${body}`).toMatch(/M3|Radar and X-ray/i);
    expect(body).toMatch(/^- \S/m);
    expect(body).toMatch(/radar/i);
    expect(body).toMatch(/X-ray/i);
  });

  it("keeps the 0.3.0 section of M2 – Creatures and shooting, once, right after 0.4.0", () => {
    const found = sections().filter((s) => headingOf("0.3.0").test(s.heading));
    expect(found).toHaveLength(1);
    expect(indexOf("0.4.0")).toBeGreaterThanOrEqual(0);
    expect(indexOf("0.3.0")).toBe(indexOf("0.4.0") + 1);
    const { heading, body } = section("0.3.0");
    expect(`${heading}\n${body}`).toMatch(/M2|Creatures and shooting/i);
    expect(body).toMatch(/^- \S/m);
  });

  it("keeps the 0.2.0 section of M1 – Walkable maze, once, right after 0.3.0", () => {
    const found = sections().filter((s) => headingOf("0.2.0").test(s.heading));
    expect(found).toHaveLength(1);
    expect(indexOf("0.2.0")).toBe(indexOf("0.3.0") + 1);
    const { heading, body } = section("0.2.0");
    expect(`${heading}\n${body}`).toMatch(/M1|Walkable maze/i);
    expect(body).toMatch(/^- \S/m);
  });

  it("keeps the 0.1.0 section after the 0.2.0 section", () => {
    expect(indexOf("0.2.0")).toBeGreaterThanOrEqual(0);
    expect(indexOf("0.1.0")).toBeGreaterThan(indexOf("0.2.0"));
  });
});
