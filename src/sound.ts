import { ghostBox } from "./core/ghosts";
import type { Box, Point } from "./core/grid";
import { mazeratBox } from "./core/mazerats";
import { nestBox } from "./core/nests";
import { shotBox } from "./core/shots";
import type { GameState } from "./core/state";
import { vermazerBox } from "./core/vermazer";
import { shortest } from "./render/view";

// Spec 3D-8, Heard area and mazeratStep: how near a shot or kill, and a step, is heard, in cells.
const HEARD = 60;
const STEP_HEARD = 30;

export type SoundName =
  | "vermazerShot"
  | "mazeratShot"
  | "mazeratHit"
  | "nestExplosion"
  | "mazeratStep"
  | "death"
  | "hit";

export interface Sound {
  readonly name: SoundName;
  /** Spec 3D-8, Positional: cells east (x) and south (y) from the Vermazer's centre to the
   * source's; undefined for a sound that is not placed. */
  readonly offset?: Point;
}

// Spec 3.2, When sounds play, and 3D-8: the sounds of a frame, for what happened in its ticks.
// `before` is the state before them and `states` the states after each of them, in order.
export function frameSounds(
  before: GameState,
  states: readonly GameState[],
): Sound[] {
  const after = states.at(-1) ?? before;
  const centre = (box: Box): Point => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });
  const from = centre(vermazerBox(after.vermazer));
  const offset = (box: Box): Point => {
    const to = centre(box);
    return {
      x: shortest(from.x, to.x, after.maze.width),
      y: shortest(from.y, to.y, after.maze.height),
    };
  };
  const squared = ({ x, y }: Point) => x * x + y * y;
  const within = (cells: number) => (o: Point) => squared(o) <= cells * cells;

  const appeared: Box[] = [];
  const killed: Box[] = [];
  states.forEach((state, i) => {
    const was = states[i - 1] ?? before;
    appeared.push(
      ...state.mazeratShots.filter((s) => (s.age ?? 0) === 0).map(shotBox),
    );
    killed.push(
      ...was.mazerats
        .filter((m) => !state.mazerats.some(({ id }) => id === m.id))
        .map(mazeratBox),
    );
    const ghosts = was.ghosts.filter(
      (g) => !state.ghosts.some(({ id }) => id === g.id),
    );
    // A ghost that burst was not killed. Ghosts can share a place, so each burst takes one.
    for (const { x, y } of state.bursts) {
      const burst = ghosts.findIndex((g) => g.x === x && g.y === y);
      if (burst >= 0) ghosts.splice(burst, 1);
    }
    killed.push(...ghosts.map(ghostBox));
  });

  const destroyed = before.nests.filter(
    (n) => !after.nests.some((m) => m.x === n.x && m.y === n.y),
  );
  const damaged = after.nests.some((n) =>
    before.nests.some((m) => m.x === n.x && m.y === n.y && m.hits < n.hits),
  );
  const [step] = after.mazerats
    .filter((m) =>
      before.mazerats.some(
        ({ id, x, y }) => id === m.id && (x !== m.x || y !== m.y),
      ),
    )
    .map((m) => offset(mazeratBox(m)))
    .filter(within(STEP_HEARD))
    .sort((a, b) => squared(a) - squared(b));

  const placed = (name: SoundName, offsets: Point[]): Sound[] =>
    offsets.map((o) => ({ name, offset: o }));
  const sounds: Sound[] = [
    ...placed("mazeratShot", appeared.map(offset).filter(within(HEARD))),
    ...placed("mazeratHit", killed.map(offset).filter(within(HEARD))),
    ...placed(
      "nestExplosion",
      destroyed.map((n) => offset(nestBox(n))),
    ),
    ...placed("mazeratStep", step === undefined ? [] : [step]),
  ];
  if (after.shotsFired > before.shotsFired) {
    sounds.push({ name: "vermazerShot" });
  }
  if (after.lives < before.lives) sounds.push({ name: "death" });
  else if (damaged && destroyed.length === 0) sounds.push({ name: "hit" });
  return sounds;
}

// Spec 3.2, How the four sounds are made: a layer's frequencies in Hz, length in ms and volume,
// a tone's low-pass frequency, and how many ms after the sound's start it begins.
interface Layer {
  readonly wave: OscillatorType | "noise";
  readonly from: number;
  readonly to: number;
  readonly ms: number;
  readonly volume: number;
  readonly lowpass?: number;
  /** The Q of a noise's band-pass. */
  readonly q?: number;
  readonly delay?: number;
}

// Spec 3.2 and 3D-8 (vermazerShot and mazeratStep).
const LAYERS: Record<Exclude<SoundName, "death" | "hit">, readonly Layer[]> = {
  vermazerShot: [
    {
      wave: "sawtooth",
      from: 1600,
      to: 120,
      ms: 180,
      volume: 0.35,
      lowpass: 800,
    },
    { wave: "sine", from: 500, to: 70, ms: 180, volume: 0.25 },
  ],
  mazeratShot: [
    {
      wave: "sawtooth",
      from: 520,
      to: 220,
      ms: 130,
      volume: 0.22,
      lowpass: 1800,
    },
  ],
  mazeratHit: [
    { wave: "triangle", from: 1800, to: 1200, ms: 30, volume: 0.2 },
    { wave: "noise", from: 2500, to: 600, ms: 140, volume: 0.6, q: 1.5 },
    { wave: "square", from: 320, to: 60, ms: 160, volume: 0.2, delay: 20 },
  ],
  nestExplosion: [
    { wave: "noise", from: 1800, to: 120, ms: 650, volume: 0.7, q: 0.9 },
    { wave: "sine", from: 110, to: 38, ms: 600, volume: 0.35 },
    {
      wave: "square",
      from: 240,
      to: 55,
      ms: 380,
      volume: 0.12,
      lowpass: 1200,
      delay: 30,
    },
  ],
  mazeratStep: [{ wave: "triangle", from: 180, to: 120, ms: 40, volume: 0.1 }],
};

// Spec 3.2: the beeps' pitches in Hz and lengths in ms.
const BEEPS = {
  death: { pitch: 160, ms: 600 },
  hit: { pitch: 440, ms: 80 },
};

// Spec 3.2 and 3D-8: at most `count` of a sound start within `ms`: for the first three as long as
// one plays, until its last source stops.
const LIMITS: Partial<Record<SoundName, { count: number; ms: number }>> = {
  mazeratShot: { count: 4, ms: 150 },
  mazeratHit: { count: 6, ms: 200 },
  nestExplosion: { count: 2, ms: 670 },
  mazeratStep: { count: 1, ms: 150 },
};

const MASTER_GAIN = 0.6;
const SILENT = 0.0001;
const ATTACK_S = 0.004;
const TAIL_S = 0.02;

export interface SoundPlayer {
  /** Turns the listener to `heading`, in degrees as the core's, and plays the sounds now, but
   * for those over their limits. */
  play(sounds: readonly Sound[], heading: number): void;
  mute(muted: boolean): void;
}

// Spec 3.2 and 3D-8: the player of the sounds on `context`, with sound on. The listener stays at
// the origin, with the map's east as x and its south as z, so that y is up.
export function createSounds(context: AudioContext): SoundPlayer {
  // The beeps go past the master gain, so mute has a gain of its own.
  const output = context.createGain();
  output.connect(context.destination);
  const master = context.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(output);
  const starts = new Map<SoundName, number[]>();

  const ramp = (
    param: AudioParam,
    [from, start]: [value: number, time: number],
    [to, end]: [value: number, time: number],
  ): void => {
    param.setValueAtTime(from, start);
    param.exponentialRampToValueAtTime(to, end);
  };

  const noise = (ms: number): AudioBufferSourceNode => {
    const { sampleRate } = context;
    const length = Math.ceil((sampleRate * ms) / 1000);
    const buffer = context.createBuffer(1, length, sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = 2 * Math.random() - 1;
    const source = context.createBufferSource();
    source.buffer = buffer;
    return source;
  };

  const playLayer = (
    layer: Layer,
    pitch: number,
    now: number,
    to: AudioNode,
  ): void => {
    const start = now + (layer.delay ?? 0) / 1000;
    const end = start + layer.ms / 1000;
    const from: [number, number] = [layer.from * pitch, start];
    const until: [number, number] = [layer.to * pitch, end];
    const gain = context.createGain();
    gain.connect(to);
    let source: AudioScheduledSourceNode;
    if (layer.wave === "noise") {
      source = noise(layer.ms);
      const filter = context.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = layer.q ?? 1;
      ramp(filter.frequency, from, until);
      source.connect(filter).connect(gain);
      ramp(gain.gain, [layer.volume, start], [SILENT, end]);
    } else {
      const tone = context.createOscillator();
      tone.type = layer.wave;
      ramp(tone.frequency, from, until);
      if (layer.lowpass === undefined) tone.connect(gain);
      else {
        const filter = context.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = layer.lowpass * pitch;
        tone.connect(filter).connect(gain);
      }
      const peak = start + ATTACK_S;
      ramp(gain.gain, [SILENT, start], [layer.volume, peak]);
      gain.gain.exponentialRampToValueAtTime(SILENT, end);
      source = tone;
    }
    source.start(start);
    source.stop(end + TAIL_S);
  };

  const beep = (pitch: number, ms: number, now: number): void => {
    const end = now + ms / 1000;
    const gain = context.createGain();
    gain.connect(output);
    ramp(gain.gain, [0.1, now], [0.001, end]);
    const tone = context.createOscillator();
    tone.type = "square";
    ramp(tone.frequency, [pitch, now], [pitch / 2, end]);
    tone.connect(gain);
    tone.start(now);
    tone.stop(end);
  };

  // Spec 3D-8, Positional.
  const panner = ({ x, y }: Point): AudioNode => {
    const node = context.createPanner();
    node.panningModel = "equalpower";
    node.distanceModel = "inverse";
    node.refDistance = 8;
    node.maxDistance = 60;
    node.positionX.value = x;
    node.positionZ.value = y;
    node.connect(master);
    return node;
  };

  // Whether a sound that starts now stays within its limit, which then counts it.
  const allowed = (name: SoundName, now: number): boolean => {
    const limit = LIMITS[name];
    if (limit === undefined) return true;
    const recent = (starts.get(name) ?? []).filter(
      (start) => now < start + limit.ms / 1000,
    );
    const free = recent.length < limit.count;
    starts.set(name, free ? [...recent, now] : recent);
    return free;
  };

  return {
    play(sounds, heading) {
      const a = (heading * Math.PI) / 180;
      // Deprecated, but Firefox's listener has no parameters such as forwardX.
      context.listener.setOrientation(Math.cos(a), 0, Math.sin(a), 0, 1, 0);
      const now = context.currentTime;
      for (const { name, offset } of sounds) {
        if (!allowed(name, now)) continue;
        if (name === "death" || name === "hit") {
          beep(BEEPS[name].pitch, BEEPS[name].ms, now);
          continue;
        }
        const pitch = 0.95 + 0.1 * Math.random();
        const to = offset === undefined ? master : panner(offset);
        for (const layer of LAYERS[name]) playLayer(layer, pitch, now, to);
      }
    },
    mute(muted) {
      output.gain.value = muted ? 0 : 1;
    },
  };
}

// Spec 3.2, Mute: the value stored for muted, and whether sound starts muted with `stored` read
// from storage, or null if nothing was.
export const MUTED = "muted";

export function mutedFrom(stored: string | null): boolean {
  return stored === MUTED;
}

// Spec 3.2, The audio context, and 3D-8, Starting the audio: the page's sounds, which start on
// `muted`. `press`, called on every key and mouse button press, makes the one context on the first
// and resumes it if it is not running, and ends once it runs. Without Web Audio, or if it fails,
// all of them do nothing.
export function pageSounds(
  muted: boolean,
): SoundPlayer & { press(): Promise<void> } {
  let pressed = false;
  let context: AudioContext | undefined;
  let player: SoundPlayer | undefined;
  return {
    async press() {
      try {
        if (!pressed) {
          pressed = true;
          context = new AudioContext();
          player = createSounds(context);
          player.mute(muted);
        }
        if (context?.state !== "running") await context?.resume();
      } catch {
        // The page goes on silently.
      }
    },
    play(sounds, heading) {
      // A context that is not running keeps its sounds, and would play them all at once later.
      if (context?.state !== "running") return;
      try {
        player?.play(sounds, heading);
      } catch {
        // The page goes on silently.
      }
    },
    mute(value) {
      muted = value;
      player?.mute(value);
    },
  };
}

// Spec 3D-8 and 4.3: the sounds of `?preview=sounds`, played by the keys 1 to 5.
const PREVIEW: readonly SoundName[] = [
  "vermazerShot",
  "mazeratShot",
  "mazeratHit",
  "nestExplosion",
  "mazeratStep",
];

// Spec 3D-8 and 4.3: writes the preview's lines into `lines` and plays each at its key, whatever
// the stored mute.
export function showSounds(lines: HTMLElement): void {
  PREVIEW.forEach((name, i) => {
    const line = document.createElement("p");
    line.textContent = `${i + 1} ${name}`;
    lines.append(line);
  });
  lines.hidden = false;
  const sounds = pageSounds(false);
  window.addEventListener("keydown", (event) => {
    const name = PREVIEW.find((_, i) => event.key === String(i + 1));
    if (name === undefined || event.repeat) return;
    void sounds.press().then(() => sounds.play([{ name }], 0));
  });
}
