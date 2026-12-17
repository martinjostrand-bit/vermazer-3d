import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Spec 5.5 (Versioning), 3D-11 (Versions: the last work package of each milestone sets its
// version, M1 0.2.0), 3D-12 (M1 – Walkable maze (0.2.0)) and 3D-12.1 WP 10: version 0.2.0 in
// `package.json` and its `CHANGELOG.md` section.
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

// The 0.2.0 section, or an empty one when there is none.
function section020(): { heading: string; body: string } {
  return (
    sections().find((s) => /^## 0\.2\.0(\s|$)/.test(s.heading)) ?? {
      heading: "",
      body: "",
    }
  );
}

describe("3D-11 Versions: M1 sets version 0.2.0", () => {
  it("is 0.2.0 in package.json", () => {
    expect(pkg.version).toBe("0.2.0");
  });
});

describe("5.5 Versioning: the CHANGELOG.md section for 0.2.0", () => {
  it("is the first section", () => {
    const [first] = sections();
    expect(first?.heading).toMatch(/^## 0\.2\.0(\s|$)/);
  });

  it("is there once", () => {
    const found = sections().filter((s) => /^## 0\.2\.0(\s|$)/.test(s.heading));
    expect(found).toHaveLength(1);
  });

  it("names the milestone, M1 – Walkable maze (3D-12)", () => {
    const { heading, body } = section020();
    expect(`${heading}\n${body}`).toMatch(/M1|Walkable maze/i);
  });

  it("lists what changed", () => {
    expect(section020().body).toMatch(/^- \S/m);
  });

  it("keeps the 0.1.0 section after it", () => {
    const headings = sections().map((s) => s.heading);
    const at = headings.findIndex((h) => /^## 0\.1\.0(\s|$)/.test(h));
    expect(at).toBeGreaterThan(0);
  });
});
