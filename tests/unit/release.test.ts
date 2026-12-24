import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Spec 5.5 (Versioning), 3D-11 (Versions: the last work package of each milestone sets its
// version, M1 0.2.0, M2 0.3.0, M3 0.4.0, M3b 0.5.0), 3D-12 (M1 – Walkable maze (0.2.0), M2 –
// Creatures and shooting (0.3.0), M3 – Radar and X-ray (0.4.0), M3b – Look and feel (0.5.0)) and
// 3D-12.1 WP 10, WP 13, WP 15 and WP 15e: version 0.5.0 in `package.json` and its `CHANGELOG.md`
// section, before the 0.4.0 section of M3.
// 6.3 rule 2, WP 15e: these tests checked version 0.4.0 as the newest (WP 15).
//
// A section of `CHANGELOG.md` begins with a line "## X.Y.Z" followed by anything (such as
// "– unreleased – Skeleton"), and runs to the next "## " line. The newest version comes first.

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  version: string;
};
const changelog = readFileSync("CHANGELOG.md", "utf8");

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

describe("3D-11 Versions: M3b sets version 0.5.0", () => {
  it("is 0.5.0 in package.json", () => {
    expect(pkg.version).toBe("0.5.0");
  });
});

describe("5.5 Versioning: the CHANGELOG.md section for 0.5.0", () => {
  it("is the first section", () => {
    const [first] = sections();
    expect(first?.heading).toMatch(headingOf("0.5.0"));
  });

  it("is there once", () => {
    const found = sections().filter((s) => headingOf("0.5.0").test(s.heading));
    expect(found).toHaveLength(1);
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

  // Spec 3D-12, M3b: spiked shots, sphere-headed Mazerats and ghosts, glowing plasma wall blasts
  // and Mazerat explosions, and the death and respawn view, from WP 15b, 15c and 15d.
  it("lists the rest of M3b: spiked shots, sphere heads, plasma, and the death and respawn view", () => {
    const { body } = section("0.5.0");
    expect(body).toMatch(/spike/i);
    expect(body).toMatch(/sphere/i);
    expect(body).toMatch(/plasma|glow/i);
    expect(body).toMatch(/death|respawn/i);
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
