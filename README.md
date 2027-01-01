# Vermazer 3D

Vermazer 3D is a first-person browser maze shooter: the rules of [Vermaze 82](https://github.com/martinjostrand-bit/snipes-web), a tribute to Snipes (1982, SuperSet Software), seen through the eyes of the Vermazer, with a radar and X-ray walls of its own. See [SPEC.md](SPEC.md) for the specification and [VERMAZE82-SPEC.md](VERMAZE82-SPEC.md) for the rules it inherits.

> Status: version 1.1.0 (M5, aiming and hints). The rules are copied from Vermaze 82 1.3.0 with their tests, and the Vermazer moves and aims freely. The page opens on the splash screen, over a drift through the maze; letters and digits set the skill level, and Enter or a click starts a game at it, drawn in first person with Three.js, with a faint grid on the floor and stars in the sky, nests, Mazerats and ghosts with square, angry heads that blink and open their mouths as they shoot, and spiked shots, as low-poly models that slide between steps, nests exploding, ghosts bursting, shots and killed Mazerats making glowing plasma blasts, a death seen from outside the Vermazer in a slow glide, as it dissolves into cubes and builds up again where it respawns, and wall edges that light up while deadly walls are on. A game that is won or lost shows its score and the best one for its skill level, kept in the browser, with Enter or R to play again and Esc for the splash. Space on the splash starts a campaign of 78 levels, A1 to Z9, with a screen of statistics after each level, a celebration screen at the end and a best score of its own. W, A, S, D and the arrow keys move and turn, the mouse turns while the pointer is locked, the left button or Space fires shots that go where the crosshair points and bounce off walls at the letters with bouncing shots, the right button or X holds X-ray, which makes the walls see-through and shows Mazerats, ghosts and nests through them while its energy lasts, and P pauses, with the mouse sensitivity on the pause overlay and Q to quit. A status line in the top-left corner shows the score, lives, skill level, nests and enemies left, a red band along the screen's edge shows where a killing shot, Mazerat, ghost or wall was, and at every letter at digits 1 to 5 a glowing strip on the floor, with an arrow in front of it, marks the doorway toward the nearest nest, or toward the last Mazerats and ghosts when no nest is left. A radar in the top-right corner shows nests, Mazerats and ghosts nearby, with the X-ray energy meter under it. Shots, kills, nest explosions, hits, deaths and Mazerats' steps are heard, the Vermazer's shot as a muffled laser and the sounds of Mazerats, ghosts and nests from where they are, and M mutes. `?seed=N` picks the maze, `?won=1` starts every game already won, for tests, `?preview=models` shows the models, and `?preview=sounds` plays the sounds.

**Live:** https://vermazer-3d.martin-jo-strand.workers.dev

## Requirements

- Node 24 (see `.nvmrc`)

Three.js is the game's one runtime dependency: the 3D renderer that SPEC.md 3D-6 and 3D-11 name.

## Run, check, test, build

```sh
npm ci            # install exact versions from the lockfile
npm run dev       # dev server with hot reload
npm run check     # type check, lint (warnings are errors), format check
npm test          # unit and simulation tests with coverage
npm run build     # production build to dist/
npm run test:e2e  # build, then Playwright tests in Chromium, Firefox and WebKit
```

Install the Playwright browsers once with `npx playwright install`. On Linux, Firefox runs headed to have WebGL, so `npm run test:e2e` needs a display, or `xvfb-run` (from xvfb) to make one; `npx playwright install --with-deps` installs it.

`npm test` fails if line coverage of `src/core/` is below 90 %. ESLint forbids `Math.random` and `Date.now` in `src/core/`, so the game stays deterministic.

## CI and deploy

The site is an assets-only Cloudflare Worker (`wrangler.jsonc`), deployed by GitHub Actions only. Cloudflare's own Git integration is off.

- **Pull request to `main`:** `checks` runs audit, check, tests, build, e2e and a Wrangler dry run. CodeQL scans the code. `preview` uploads a preview version and comments its URL on the PR. `checks` and CodeQL must pass before merging.
- **Merge to `main`:** verified PRs merge automatically once `checks` and CodeQL are green. On `main`, `checks` runs again and `preview` uploads a staging preview, whose URL is in the run summary. Nothing is deployed.
- **Release tag `v*`** (pushed by `/release`, once per milestone): `checks` runs, then `deploy` waits for approval, deploys the tested `dist/` and smoke-tests the production URL.

To approve a production deploy: **Actions** → the waiting run → **Review deployments** → tick **production** → **Approve and deploy**. There is no admin bypass.

Secrets (**Settings → Secrets and variables → Actions**): `CLOUDFLARE_API_TOKEN` (_Workers Scripts:Edit_ and _Account Settings:Read_ only) and `CLOUDFLARE_ACCOUNT_ID`.

To roll back: `npx wrangler rollback`, or Cloudflare dashboard → Worker → **Deployments**.

## Layout

| Path                | Purpose                                                    |
| ------------------- | ---------------------------------------------------------- |
| `src/core/`         | Pure game logic, copied from Vermaze 82 1.3.0              |
| `src/render/`       | Three.js renderer, models, effects, and pure views         |
| `src/input/`        | Keyboard and mouse to the core's input, as pure functions  |
| `src/page.ts`       | The page's options, game loop and X-ray, as pure functions |
| `src/screens.ts`    | The end screens' text, keys and fades, as pure functions   |
| `src/sound.ts`      | The sounds of a frame, their player and `?preview=sounds`  |
| `src/main.ts`       | Entry point: the game, or a `?preview`                     |
| `src/game.ts`       | The game page: screens, controls, pause and the game loop  |
| `tests/unit/`       | Unit tests                                                 |
| `tests/sim/`        | Headless whole-game simulations                            |
| `tests/e2e/`        | Playwright tests                                           |
| `scripts/e2e.js`    | Runs the Playwright tests, in a virtual display if needed  |
| `.github/`          | Workflows and Dependabot                                   |
| `SPEC.md`           | Specification                                              |
| `VERMAZE82-SPEC.md` | Frozen copy of the Vermaze 82 specification, for its rules |

## License & credits

- © 2026 Martin Strand
- Specification by Martin Strand
- Code by Claude
- Released under the MIT License, see [LICENSE](LICENSE)
- Vermazer 3D is a tribute to Snipes (1982, SuperSet Software)
