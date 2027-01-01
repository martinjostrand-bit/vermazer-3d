# Changelog

## 1.1.0 – 2027-01-01 – M5, Aiming and hints

- The Vermazer's shot sounds like a muffled laser gun.
- A crosshair shows where the Vermazer's shots go while it is in play in first person.
- The maze guide has an arrow on the floor in front of its strip, pointing out through the doorway to take.
- The maze guide is shown at every letter at digits 1 to 5, and never at digits 6 to 9, in place of the letters A to E at any digit.
- With no nest left, the maze guide leads to the nearest Mazerat or ghost.

## 1.0.0 – 2026-12-26 – M4, Game flow, sound and campaign

- Sounds for shots, killed Mazerats and ghosts, nest explosions, nest hits, deaths and, new, Mazerats' steps, made at run time. Those of Mazerats, ghosts and nests come from where they are, as heard by the Vermazer at its heading.
- M mutes and unmutes, and mute is kept in the browser. `?preview=sounds` plays each sound.
- A game that is won or lost shows its score and the best score for its skill level, kept in the browser, with Enter or R to play again and Esc for the splash.
- A campaign of 78 levels, A1 to Z9, with a screen of statistics after each level, a celebration screen at the end and a best score of its own.
- The HUD, the death flash and the maze guide of this milestone came with 0.5.0.

## 0.5.0 – 2026-12-25 – M3b, Look and feel

- The floor has a faint grid along the cell edges in the wall-edge blue, stronger every 4 cells, and the sky a still field of 400 stars, so speed and turning read in first person.
- The Vermazer's blue shot is a spiked sphere, and the yellow sphere shot is smaller.
- Mazerats and ghosts have the square, angry head of Vermaze 82 as a model, turned to their direction, with its shade facet, eyes, glints, mouth and teeth on the front. They blink now and then, and a Mazerat opens its mouth when its shot appears. The spear half stays an arrow, lowered so it does not hide the face.
- A shot touching a wall makes a glowing blue plasma blast, and a Mazerat killed by a shot a glowing green plasma explosion.
- On a death the camera glides out behind and above the Vermazer, which dissolves into cubes and builds up again where it respawns, with the walls in between see-through, before the camera glides back into first person. The view is slow enough to follow: 1.2 s to glide out and dissolve, and 1.4 s to build up and glide back.
- From M4: a status line in the top-left corner shows the score, lives, skill level, nests and enemies left (the HUD), a red death flash along the screen's edge shows where the kill came from, and at the letters A to E the maze guide marks the doorway toward the nearest nest with a glowing strip on the floor.

## 0.4.0 – 2026-12-25 – M3, Radar and X-ray

- A heading-up radar in the top-right corner shows nests, Mazerats in groups, close threats alone, and ghosts within 40 cells, and no walls or shots.
- Holding the right mouse button or X turns on X-ray: wall surfaces fade to see-through over 200 ms with their edges solid, and Mazerats, ghosts and nests show on top of the walls.
- X-ray uses energy, shown by a meter under the radar: 5 s of use from full, 15 s to refill from empty, a new press needed after it runs out, and full at each game start.

## 0.3.0 – 2026-12-24 – M2, Creatures and shooting

- Games have nests, Mazerats and ghosts again, drawn as low-poly models that slide between steps; `?preview=models` shows every model.
- The Vermazer fires free-aim shots along its heading, which bounce off walls like mirrors at the letters with bouncing shots, and stop within 10° of head-on.
- A destroyed nest explodes in 3D with a ring, eight spinning cubes and a flash, and a bursting ghost swells and pops into a ring and ten drops.
- The view fades to dark when the Vermazer dies and back when it respawns.
- Wall edges turn #9fdcff while deadly walls are on.

## 0.2.0 – 2026-12-17 – M1, Walkable maze

- The Vermazer moves and turns freely, with flush stops, slides along walls and wrap-around; it is hit by its exact footprint, and deadly walls kill it.
- The maze is drawn in first person with Three.js, with fog and no seam across its edges.
- W, A, S, D and the arrow keys move and turn, the mouse turns while the pointer is locked, and P pauses, with the mouse sensitivity on the pause overlay.
- The page opens on the splash screen, over a drift through the maze. Letters and digits set the skill level, Enter or a click starts a game at it, and Space a campaign at A1. The last skill level started is stored, and a lost game returns to the splash.
- Until M2 every game, a campaign's included, is a walk through the maze with no nests or Mazerats.

## 0.1.0 – unreleased – Skeleton

- Tooling, CI and publishing set up as for Vermaze 82.
- The rules and their tests copied from Vermaze 82 1.3.0.
- A page that shows the title and version.
