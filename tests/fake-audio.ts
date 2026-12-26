// Spec 6.1 (a recording audio context), 3D-8, 3.2 and 3D-12.1 WP 18: a stand-in for the browser's
// Web Audio, for tests/unit/sound.test.ts and tests/e2e/sound.spec.ts. It makes no sound; it keeps
// the nodes made with it, how they are connected, and every value its parameters are given over
// time, so that a test can read what would be heard.
//
// `installFakeAudio(mode)` puts it in place of `AudioContext`. Playwright also sends the function to
// the page as text, so it uses nothing from outside itself.
//
// - The context's time is `performance.now()`, and a source's "ended" event comes from a timeout, so
//   both follow the test's stopped clock (`vi.useFakeTimers()`, `page.clock`).
// - It has the context's own methods that 3.2 and 3D-8 need: `createOscillator`, `createGain`,
//   `createBiquadFilter`, `createBuffer`, `createBufferSource`, `createPanner` and `resume`, and the
//   listener. Node constructors such as `new GainNode(context)` take only a real context.
// - A new context is "suspended" and starts running at once, or, while `__audio.blocked`, only at a
//   later `resume()`, as a browser that does not yet let sound start does.
//
// Modes: "works"; "legacy", whose listener has only the older `setPosition` and `setOrientation`, as
// Firefox's; "none", with no Web Audio; "throws", whose constructor fails; "broken", none of whose
// nodes can be made; "rejects", whose `resume()` is refused.

export type AudioMode =
  "works" | "legacy" | "none" | "throws" | "broken" | "rejects";

export interface FakeParam {
  value: number;
  /** The value at a time in seconds, along the ramps given. */
  at(time: number): number;
}

export interface FakeNode {
  readonly kind:
    "destination" | "gain" | "filter" | "panner" | "oscillator" | "noise";
  readonly outputs: FakeNode[];
  /** An oscillator's wave or a filter's type. */
  type?: string;
  readonly gain?: FakeParam;
  readonly frequency?: FakeParam;
  readonly Q?: FakeParam;
  readonly positionX?: FakeParam;
  readonly positionY?: FakeParam;
  readonly positionZ?: FakeParam;
  readonly panningModel?: string;
  readonly distanceModel?: string;
  readonly refDistance?: number;
  readonly maxDistance?: number;
  /** A noise source's samples. */
  readonly buffer?: AudioBuffer | null;
  /** When a source starts and stops, in seconds; undefined until it is told to. */
  startsAt?: number;
  stopsAt?: number;
}

export interface FakeListener {
  /** The listener's place, the way it faces and its up, each x, y and z, at a time in seconds. */
  at(time: number): { position: number[]; forward: number[]; up: number[] };
}

export interface FakeContext {
  readonly currentTime: number;
  state: string;
  readonly destination: FakeNode;
  readonly listener: FakeListener;
  /** The sources started, in order. */
  readonly sources: FakeNode[];
  /** Calls of `resume()`. */
  resumed: number;
  /** The ways from a node to the output, each the nodes on it after the first, the output left
   * out. */
  paths(from: FakeNode): FakeNode[][];
}

/** A source started in the page: whether it could be heard then, and through a panner. */
export interface FakeStart {
  readonly wave: string;
  readonly frequency: number;
  readonly heard: boolean;
  readonly placed: boolean;
}

export interface FakeAudioLog {
  readonly contexts: FakeContext[];
  readonly starts: FakeStart[];
  blocked: boolean;
}

export function installFakeAudio(mode: AudioMode = "works"): void {
  const scope = globalThis as unknown as Record<string, unknown>;
  const log: FakeAudioLog = { contexts: [], starts: [], blocked: false };
  scope["__audio"] = log;
  Reflect.deleteProperty(scope, "webkitAudioContext");
  Reflect.deleteProperty(scope, "AudioContext");
  if (mode === "none") return;

  const now = (): number => performance.now() / 1000;

  interface ParamEvent {
    readonly how: "set" | "exponential" | "linear";
    readonly value: number;
    readonly time: number;
  }
  const makeParam = (initial: number) => {
    let events: ParamEvent[] = [{ how: "set", value: initial, time: now() }];
    const add = (how: ParamEvent["how"], value: number, time: number): void => {
      if (!Number.isFinite(value) || !Number.isFinite(time)) {
        throw new TypeError("not a finite number");
      }
      if (how === "exponential" && value === 0) {
        throw new RangeError("an exponential ramp cannot reach 0");
      }
      const from = Math.max(time, now());
      const later = events.filter((e) => e.time > from);
      events = [
        ...events.filter((e) => e.time <= from),
        { how, value, time: from },
        ...later,
      ];
    };
    const at = (time: number): number => {
      const i = events.findLastIndex((e) => e.time <= time);
      if (i < 0) return initial;
      const from = events[i];
      const to = events.at(i + 1);
      if (to === undefined || to.how === "set") return from.value;
      const part = (time - from.time) / (to.time - from.time);
      return to.how === "linear"
        ? from.value + (to.value - from.value) * part
        : from.value * (to.value / from.value) ** part;
    };
    const param = {
      get value(): number {
        return at(now());
      },
      set value(value: number) {
        add("set", value, now());
      },
      at,
      setValueAtTime(value: number, time: number) {
        add("set", value, time);
        return param;
      },
      exponentialRampToValueAtTime(value: number, time: number) {
        add("exponential", value, time);
        return param;
      },
      linearRampToValueAtTime(value: number, time: number) {
        add("linear", value, time);
        return param;
      },
      cancelScheduledValues(time: number) {
        events = events.filter((e) => e.time < time);
        return param;
      },
    };
    return param;
  };

  const makeListener = () => {
    const place = [0, 0, 0].map(makeParam);
    const facing = [0, 0, -1, 0, 1, 0].map(makeParam);
    const all = {
      at: (time: number) => ({
        position: place.map((p) => p.at(time)),
        forward: facing.slice(0, 3).map((p) => p.at(time)),
        up: facing.slice(3).map((p) => p.at(time)),
      }),
      setPosition(...to: number[]) {
        place.forEach((p, i) => (p.value = to[i]));
      },
      setOrientation(...to: number[]) {
        facing.forEach((p, i) => (p.value = to[i]));
      },
    };
    if (mode === "legacy") return all;
    const [positionX, positionY, positionZ] = place;
    const [forwardX, forwardY, forwardZ, upX, upY, upZ] = facing;
    return {
      ...all,
      ...{ positionX, positionY, positionZ },
      ...{ forwardX, forwardY, forwardZ, upX, upY, upZ },
    };
  };

  const makeContext = () => {
    const paths = (from: FakeNode): FakeNode[][] =>
      from.outputs.flatMap((to) =>
        to.kind === "destination"
          ? [[]]
          : paths(to).map((rest) => [to, ...rest]),
      );

    const makeNode = <T extends object>(kind: FakeNode["kind"], own: T) => {
      if (mode === "broken") throw new Error("no audio device");
      const outputs: FakeNode[] = [];
      return Object.assign(own, {
        kind,
        outputs,
        connect(to: FakeNode): FakeNode {
          if (!outputs.includes(to)) outputs.push(to);
          return to;
        },
        disconnect(to?: FakeNode): void {
          if (to === undefined) outputs.length = 0;
          else if (outputs.includes(to)) outputs.splice(outputs.indexOf(to), 1);
        },
      });
    };

    const makeSource = <T extends object>(
      kind: "oscillator" | "noise",
      own: T,
    ) => {
      const ended: (() => void)[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const source = Object.assign(makeNode(kind, own), {
        startsAt: undefined as number | undefined,
        stopsAt: undefined as number | undefined,
        onended: null as ((event: Event) => void) | null,
        addEventListener(type: string, listener: () => void): void {
          if (type === "ended") ended.push(listener);
        },
        start(when = 0): void {
          if (source.startsAt !== undefined) throw new Error("started twice");
          source.startsAt = Math.max(when, now());
          context.sources.push(source);
          // Once the code that started it has connected it.
          queueMicrotask(() => {
            const node: FakeNode = source;
            const ways = paths(node);
            log.starts.push({
              wave: node.type ?? "noise",
              frequency: node.frequency?.at(source.startsAt ?? 0) ?? 0,
              heard:
                context.state === "running" &&
                ways.some((way) =>
                  way.every((n) => n.gain === undefined || n.gain.value > 0),
                ),
              placed: ways.some((way) => way.some((n) => n.kind === "panner")),
            });
          });
        },
        stop(when = 0): void {
          if (source.startsAt === undefined) throw new Error("not started");
          source.stopsAt = Math.max(when, now());
          clearTimeout(timer);
          timer = setTimeout(
            () => {
              source.onended?.(new Event("ended"));
              for (const listener of ended) listener();
            },
            (source.stopsAt - now()) * 1000,
          );
        },
      });
      return source;
    };

    const context = {
      get currentTime(): number {
        return now();
      },
      sampleRate: 8000,
      state: "suspended",
      resumed: 0,
      destination: { kind: "destination", outputs: [] } as FakeNode,
      listener: makeListener(),
      sources: [] as FakeNode[],
      paths,
      resume(): Promise<void> {
        context.resumed++;
        if (mode === "rejects") {
          return Promise.reject(new DOMException("refused", "NotAllowedError"));
        }
        // As in a browser that does not let sound start yet, it waits.
        if (log.blocked) return new Promise(() => undefined);
        context.state = "running";
        return Promise.resolve();
      },
      createGain: () => makeNode("gain", { gain: makeParam(1) }),
      createBiquadFilter: () =>
        makeNode("filter", {
          type: "lowpass",
          frequency: makeParam(350),
          Q: makeParam(1),
          gain: undefined,
        }),
      createPanner: () => {
        const place = [0, 0, 0].map(makeParam);
        const [positionX, positionY, positionZ] = place;
        return makeNode("panner", {
          ...{ positionX, positionY, positionZ },
          panningModel: "equalpower",
          distanceModel: "inverse",
          refDistance: 1,
          maxDistance: 10000,
          rolloffFactor: 1,
          setPosition(...to: number[]) {
            place.forEach((p, i) => (p.value = to[i]));
          },
        });
      },
      createOscillator: () =>
        makeSource("oscillator", {
          type: "sine",
          frequency: makeParam(440),
        }),
      createBufferSource: () =>
        makeSource("noise", { buffer: null as AudioBuffer | null }),
      createBuffer(channels: number, length: number, sampleRate: number) {
        const data = Array.from(
          { length: channels },
          () => new Float32Array(length),
        );
        return {
          ...{ length, sampleRate, numberOfChannels: channels },
          duration: length / sampleRate,
          getChannelData: (channel: number) => data[channel],
          copyToChannel: (from: Float32Array, channel: number) =>
            data[channel].set(from),
        };
      },
    };
    return context;
  };

  function AudioContext(): FakeContext {
    if (mode === "throws") throw new Error("no audio device");
    const context = makeContext();
    log.contexts.push(context);
    if (!log.blocked && mode !== "rejects") {
      queueMicrotask(() => (context.state = "running"));
    }
    return context;
  }
  scope["AudioContext"] = AudioContext;
}
