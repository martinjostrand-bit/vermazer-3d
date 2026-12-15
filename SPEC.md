# Vermazer 3D — Specification

Dec 15, 2026 · @Martin · Draft v0.1

## Origin and inherited rules

Vermazer 3D started as an addendum to the Vermaze 82 specification, and became a project of its own on Dec 15, 2026. `VERMAZE82-SPEC.md` is a frozen copy of the Vermaze 82 specification at version 1.3.0 (spec v0.30, commit 8fdb2b3 of `martinjostrand-bit/snipes-web`), and `src/core/` and its tests are copied from the same commit.

- Everything in `VERMAZE82-SPEC.md` holds for Vermazer 3D unless this document says otherwise: the rules (2), the architecture (4), tooling and CI (5), testing (6), publishing (7), the guardrails (8) and how work packages run (9.2). Section numbers without a document name refer to it.
- Its 2D presentation (3, 3.1–3.4, the sprites, sounds and effects) does not apply; this document replaces it.
- Where it names Vermaze 82's repository, Worker, URL or release title, read this project's: `martinjostrand-bit/vermazer-3d`, the Worker `vermazer-3d`, `https://vermazer-3d.martin-jo-strand.workers.dev` and "Vermazer 3D X.Y.Z".
- **Porting rules.** The two games now keep separate copies of the rules. A rule change or bug fix in either is carried over by hand, in its own pull request, and the CHANGELOG says where it came from (for example "Ported from Vermaze 82 1.4.0").
- Version 0.1.0 is the skeleton: tooling, CI, the copied rules with their tests, and a page that shows the title and version.

## Purpose

Vermazer 3D is a separate game, not a mode of Vermaze 82. It keeps the rules of Vermaze 82 (maze, Mazerats, nests, ricocheting shots, scoring) and shows them in first person through the eyes of the Vermazer.

- Own name, own splash screen, own URL and own release cycle.
- Same MIT license, copyright holder and credits as Vermaze 82: specification by Martin Strand, coding by Claude.
- Gameplay rules are inherited from the Vermaze 82 specification unless this addendum says otherwise.
- Two additions exist only in Vermazer 3D: the radar and X-ray walls.

## Splash screen

The game opens on its own splash screen, visually distinct from Vermaze 82 but clearly from the same family.

- Title: **Vermazer 3D**. Subtitle: _Mutant Sniper Maze Rats_.
- Background: a slow first-person drift through a dim maze corridor, rendered live by the game engine.
- Shown: start prompt ("Click to play" on desktop, "Tap to play" on mobile), a short controls summary, high score, credits line and a link to the source repository.
- Starting the game also requests pointer lock on desktop, since that needs a user click anyway.
- Pressing Esc during play pauses the game and returns to a pause overlay styled like the splash screen.

## Rendering and world

The game renders with Three.js (WebGL) on the same grid as Vermaze 82; each maze cell becomes a floor tile and each wall a solid block.

- Camera at eye height in the Vermazer's cell, with smooth movement between cells and free horizontal turning. No jumping and no vertical aim.
- Mazerats and nests are simple low-poly or billboard sprites with a retro look; shots are bright projectiles that ricochet as in Vermaze 82.
- The maze edges wrap as in Vermaze 82. The renderer draws neighbouring copies of the maze near the edge so the player can see across it without a visible seam.
- Audio is positional (Web Audio), so Mazerats approaching from behind or the side can be heard before they are seen.
- Target: 60 fps on a mid-range laptop and a recent phone.

## Controls

| Action                    | Desktop                 | Mobile                                              |
| ------------------------- | ----------------------- | --------------------------------------------------- |
| Move forward/back, strafe | W A S D or arrow keys   | Left virtual stick                                  |
| Turn                      | Mouse (pointer lock)    | Right virtual stick or drag on right half of screen |
| Fire                      | Left mouse button       | Fire button                                         |
| X-ray walls               | Hold right mouse button | X-ray button (hold)                                 |
| Pause                     | Esc                     | Pause button                                        |

Mouse sensitivity is adjustable in the pause overlay and remembered between sessions.

## Radar

A round radar in the top-right corner shows nests in red and groups of Mazerats in green, over an area about the size of one screen in Vermaze 82.

- **Range:** the radar covers the same number of maze cells as the visible playfield in Vermaze 82, centred on the Vermazer. It wraps across maze edges like the maze itself.
- **Orientation:** heading-up; the Vermazer is a fixed arrow in the centre pointing up, and the map turns around it.
- **Nests:** one red dot per nest.
- **Mazerat groups:** Mazerats within 2 cells of each other merge into one green dot whose size grows with the number of Mazerats in the group.
- **Close threats:** a lone Mazerat within 3 cells of the Vermazer gets its own small green dot, so it is never hidden in a group.
- **Walls:** not shown; the maze layout is found with X-ray walls.
- **Size:** about 20% of the screen height on desktop; on mobile it is placed so it does not overlap the touch controls.

## X-ray walls

Holding the right mouse button (the X-ray button on mobile) makes all walls semi-transparent for a limited time, so the player can see the maze layout and what lies behind the walls.

- **Sight only:** walls still block movement, Mazerats and shots, and ricochets work as normal.
- **Edges stay solid:** wall outlines are drawn as solid lines at all times, so the shape of the maze stays readable when the surfaces fade to about 25% opacity.
- **Enemies behind walls:** Mazerats and nests seen through walls glow faintly so they stand out.
- **Energy:** an X-ray meter next to the radar. Full meter = 5 seconds of X-ray. It drains only while X-ray is active and recharges in 15 seconds when not in use. X-ray cannot start below 10% energy.
- **Transition:** walls fade in and out over about 0.2 seconds, not instantly.
- **Mazerats are unaffected:** they cannot see through walls and do not react to X-ray.

## Code and repository

Vermazer 3D has its own repository, `martinjostrand-bit/vermazer-3d`, with the same tooling, CI and publishing setup as Vermaze 82 (Origin and inherited rules). It was first planned inside the Vermaze 82 repository, with the rules in a `shared/` folder; that plan was dropped on Dec 15, 2026, in favour of separate tracks.

- `src/core/` holds the rules, copied from Vermaze 82, with no rendering code (4.2, 4.3).
- Vermazer 3D adds its own renderer, controls, radar, X-ray, splash screen and audio.
- Keep it simple: no engine framework beyond Three.js, its one runtime dependency (8), and no build steps that Vermaze 82 does not already have.
- Stored values use keys that begin with `vermazer-3d.`; the games are served from different origins, so they share none.

## Open questions

- [ ] Radar orientation: keep heading-up, or use a fixed north-up radar?
- [ ] Radar walls: confirm that walls are left out of the radar.
- [ ] X-ray numbers: are 5 seconds of use and 15 seconds of recharge the right feel, or should they be tuned after playtesting?
- [ ] Should Mazerats be able to wound the Vermazer from behind without warning, or should a hit direction indicator flash on screen?
- [ ] Is mobile support required for the first release, or can it follow later?

Raised where this document meets the Vermaze 82 specification (Dec 14):

- [ ] Movement and aim: Vermaze 82 moves the Vermazer in 8 directions, one cell per step, and its shots fly in the same 8 directions (VERMAZE82-SPEC.md 2.2, 2.5, 2.8). Free turning, strafing and firing along the heading do not fit those rules. Options: turning snaps to the 8 directions with a smooth camera turn; or this game gets its own movement and aim rules in its copy of `src/core/`.
- [ ] Units: does "cell" in this addendum (floor tiles, "within 2 cells", "within 3 cells") mean a character cell of Vermaze 82 spec 2.10, where walls are 1-cell lines between 15 × 11 rooms and a Mazerat is 4 × 2 cells, or a larger block? This sets the radar distances and how walls are modelled.
- [ ] The Vermazer's 4 × 4 cell footprint and the corridor sizes (VERMAZE82-SPEC.md 2.10): where is the camera inside the footprint, and how tall are walls and sprites?
- [ ] Mobile controls are a non-goal in 8. They are in the controls above: is that the exception for this game (see the mobile question above)?
- [ ] Which skill levels and options does Vermazer 3D offer: the full A1–Z9 letter and digit choice, the campaign, both?
