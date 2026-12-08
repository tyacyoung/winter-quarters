/**
 * Soundscape: recorded foley samples (Kenney, CC0, in public/sfx) played through
 * the Web Audio API with a shared room reverb and a gentle limiter. Each cue picks
 * a different take and nudges its pitch, so repeated taps never sound mechanical.
 * Wind is synthesised because it has to swell and drift.
 * Mute persists in localStorage under `wq-mute`. Haptics are separate (`haptics.ts`).
 */

import { findBorder, type DispatchEvent, type MapGraph, type PlayerId, type TerritoryId } from "@winter-quarters/core-sim";
import { pulse } from "./haptics";

const MUTE_KEY = "wq-mute";
const MASTER_LEVEL = 0.85;

/** Sample families and how many takes each has in public/sfx (`name-0.mp3`, `name-1.mp3`, ...). */
const BANK = {
  tap: 5, // light wooden counter
  place: 3, // wooden block set down
  page: 3, // map page turning
  cloth: 2, // a coat brushing past
  seal: 1, // book shut: the dispatch is sealed
  thud: 1, // heavy soft impact
  dig: 1, // spade into frozen earth
  step: 5, // boots in snow
  crunch: 3, // gunfire crack
  boom: 2, // cannon
  ice: 2, // ice splitting
  bell: 1, // signal bell
  card: 3, // a card laid on the table
  slide: 3, // a card drawn across the table
  fan: 1, // cards fanned out
  shove: 2, // a card pushed back
} as const;
type SampleName = keyof typeof BANK;

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let reverbIn: GainNode | null = null;
let musicBus: GainNode | null = null;
let muted = readMute();
const EFFECTS_KEY = "frost-effects-volume";
let effectsVolume = readEffectsVolume();

function readEffectsVolume(): number {
  try {
    const saved = Number(localStorage.getItem(EFFECTS_KEY) ?? "1");
    return Number.isFinite(saved) ? Math.min(1, Math.max(0, saved)) : 1;
  } catch {
    return 1;
  }
}

/** Squared, so the slider feels even to the ear. */
function effectsLevel(): number {
  return muted ? 0 : MASTER_LEVEL * effectsVolume * effectsVolume;
}

/** The player's own level for sound effects, 0 to 1. Music has its own (`music.ts`). */
export function getEffectsVolume(): number {
  return effectsVolume;
}

export function setEffectsVolume(value: number): void {
  effectsVolume = Math.min(1, Math.max(0, value));
  try {
    localStorage.setItem(EFFECTS_KEY, String(effectsVolume));
  } catch {
    /* ignore quota / private mode */
  }
  if (masterGain) masterGain.gain.value = effectsLevel();
}
const buffers = new Map<SampleName, AudioBuffer[]>();
const lastTake = new Map<SampleName, number>();
let loading: Promise<void> | null = null;

function readMute(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeMute(value: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

/** A short, dark, stereo room: a tent or a stone farmhouse, not a cathedral. */
function roomImpulse(ac: AudioContext, seconds = 1.6): AudioBuffer {
  const length = Math.floor(ac.sampleRate * seconds);
  const ir = ac.createBuffer(2, length, ac.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = ir.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      // One-pole low-pass on the noise darkens the tail.
      smooth = smooth * 0.6 + (Math.random() * 2 - 1) * 0.4;
      data[i] = smooth * Math.pow(1 - t, 3.2);
    }
  }
  return ir;
}

function ensureCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ac = new AC();
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 10;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    limiter.connect(ac.destination);

    masterGain = ac.createGain();
    masterGain.gain.value = effectsLevel();
    masterGain.connect(limiter);
    // The score and the wind skip the effects fader, so each has its own volume.
    musicBus = ac.createGain();
    musicBus.gain.value = MASTER_LEVEL;
    musicBus.connect(limiter);

    const convolver = ac.createConvolver();
    convolver.buffer = roomImpulse(ac);
    const wet = ac.createGain();
    wet.gain.value = 0.32;
    reverbIn = ac.createGain();
    reverbIn.connect(convolver);
    convolver.connect(wet);
    wet.connect(masterGain);
    audioCtx = ac;
  }
  return audioCtx;
}

/** The shared output for other sound modules (the score, the wind). Null until a gesture wakes audio. */
export function audioBus(): { readonly ac: AudioContext; readonly out: GainNode } | null {
  const ac = ensureCtx();
  if (!ac || !musicBus) return null;
  return { ac, out: musicBus };
}

/** The effects fader, for ambience that should follow the effects volume (the wind). */
export function effectsBus(): GainNode | null {
  return masterGain;
}

function loadBank(ac: AudioContext): Promise<void> {
  if (loading) return loading;
  const base = `${import.meta.env.BASE_URL}sfx/`;
  const jobs: Promise<void>[] = [];
  for (const [name, takes] of Object.entries(BANK) as [SampleName, number][]) {
    const slots: (AudioBuffer | undefined)[] = new Array(takes);
    for (let i = 0; i < takes; i += 1) {
      jobs.push(
        fetch(`${base}${name}-${i}.mp3`)
          .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
          .then((data) => ac.decodeAudioData(data))
          .then((buffer) => {
            slots[i] = buffer;
            buffers.set(name, slots.filter((b): b is AudioBuffer => b !== undefined));
          })
          .catch(() => undefined),
      );
    }
  }
  loading = Promise.all(jobs).then(() => undefined);
  return loading;
}

/** Browsers only allow audio after a gesture: wake the context and fetch the samples on the first one. */
function prime(): void {
  const ac = ensureCtx();
  if (!ac) return;
  if (ac.state === "suspended") void ac.resume();
  void loadBank(ac);
}
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", prime, { once: true, capture: true });
  window.addEventListener("keydown", prime, { once: true, capture: true });
}

function ready(): AudioContext | null {
  if (muted) return null;
  const ac = ensureCtx();
  if (!ac) return null;
  if (ac.state === "suspended") void ac.resume();
  void loadBank(ac);
  return ac;
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  writeMute(value);
  if (masterGain) masterGain.gain.value = effectsLevel();
}

export function toggleMute(): boolean {
  setMuted(!muted);
  return muted;
}

interface Voice {
  /** Peak level, 0 to 1. */
  readonly gain?: number;
  /** Playback rate; 1 is the recording's own pitch. */
  readonly rate?: number;
  /** Random spread applied to the rate (0.06 = up to 6% either way). */
  readonly vary?: number;
  /** Seconds from now. */
  readonly delay?: number;
  /** Send level into the room reverb. */
  readonly room?: number;
  /** Stereo position, -1 to 1. */
  readonly pan?: number;
  /** Low-pass cutoff in Hz, to push a sound into the distance. */
  readonly muffle?: number;
}

function pickTake(name: SampleName): AudioBuffer | null {
  const takes = buffers.get(name);
  if (!takes || takes.length === 0) return null;
  if (takes.length === 1) return takes[0]!;
  const last = lastTake.get(name) ?? -1;
  let index = Math.floor(Math.random() * takes.length);
  if (index === last) index = (index + 1) % takes.length;
  lastTake.set(name, index);
  return takes[index]!;
}

function sample(ac: AudioContext, name: SampleName, voice: Voice = {}): void {
  const buffer = pickTake(name);
  if (!buffer || !masterGain) return;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const vary = voice.vary ?? 0.05;
  src.playbackRate.value = (voice.rate ?? 1) * (1 + (Math.random() * 2 - 1) * vary);

  let node: AudioNode = src;
  if (voice.muffle) {
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = voice.muffle;
    node.connect(filter);
    node = filter;
  }
  const g = ac.createGain();
  g.gain.value = voice.gain ?? 0.6;
  node.connect(g);
  node = g;
  if (voice.pan && ac.createStereoPanner) {
    const panner = ac.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, voice.pan));
    node.connect(panner);
    node = panner;
  }
  node.connect(masterGain);
  if (reverbIn && (voice.room ?? 0.25) > 0) {
    const send = ac.createGain();
    send.gain.value = voice.room ?? 0.25;
    node.connect(send);
    send.connect(reverbIn);
  }
  src.start(ac.currentTime + (voice.delay ?? 0));
}

const spread = () => Math.random() * 0.6 - 0.3;

// --- Planning --------------------------------------------------------------------

/** A wooden counter touched on the map table: selecting a territory. */
export function playPlanningTap(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "tap", { gain: 0.32, rate: 1.15, vary: 0.08, room: 0.12 });
}

/** Same tap, used for small interface confirmations. */
export function playWoodClick(): void {
  playPlanningTap();
}

/** A block of militia set down on a territory. */
export function playMilitia(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "place", { gain: 0.5, rate: 1.05, vary: 0.07, room: 0.15 });
}

/** Drawing a march: the map page shifts under your hand. */
export function playMarchDrawn(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "page", { gain: 0.35, rate: 1.1, vary: 0.06, room: 0.1 });
}

/** A march committed to the dispatch. */
export function playMarchSet(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "place", { gain: 0.42, rate: 0.9, vary: 0.05, room: 0.15 });
  sample(ac, "cloth", { gain: 0.18, rate: 1.1, delay: 0.03, room: 0.05 });
}

/** Ordering earthworks: a spade bites into frozen ground. */
export function playEntrenchSet(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "dig", { gain: 0.5, rate: 1, vary: 0.06, room: 0.2 });
}

/** Lock In: the dispatch book shuts with a heavy thump. Always vibrates, even muted. */
export function playSealStamp(): void {
  pulse("lockIn");
  const ac = ready();
  if (!ac) return;
  sample(ac, "seal", { gain: 0.75, rate: 0.85, vary: 0.03, room: 0.35 });
  sample(ac, "thud", { gain: 0.45, rate: 0.75, vary: 0.03, room: 0.2, delay: 0.01 });
}

/** The sealed orders are opened: dispatches unfold on the table, then a drum. */
export function playOrdersRevealed(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "page", { gain: 0.4, rate: 0.95, vary: 0.05, room: 0.2, pan: -0.3 });
  sample(ac, "page", { gain: 0.36, rate: 1.1, vary: 0.05, room: 0.2, pan: 0.3, delay: 0.16 });
  sample(ac, "thud", { gain: 0.5, rate: 0.6, vary: 0.02, room: 0.5, delay: 0.42 });
}

/** A signal dropped on the map: a small bell. */
export function playPingDrop(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "bell", { gain: 0.16, rate: 2.1, vary: 0.02, room: 0.4 });
  sample(ac, "tap", { gain: 0.22, rate: 1.2, vary: 0.08, room: 0.1 });
}

/** A reaction from the table: a light double tap. */
export function playEmote(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "tap", { gain: 0.24, rate: 1.6, vary: 0.05, room: 0.15 });
  sample(ac, "tap", { gain: 0.18, rate: 1.9, vary: 0.05, room: 0.15, delay: 0.07 });
}

// --- Cards -----------------------------------------------------------------------

/** A card picked up from the hand. */
export function playCardArm(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "slide", { gain: 0.4, rate: 1.05, vary: 0.06, room: 0.1 });
}

/** A card laid on a territory. */
export function playCardSet(): void {
  pulse("card");
  const ac = ready();
  if (!ac) return;
  sample(ac, "card", { gain: 0.55, rate: 1, vary: 0.05, room: 0.15 });
  sample(ac, "tap", { gain: 0.2, rate: 0.9, vary: 0.05, room: 0.1, delay: 0.05 });
}

/** A card taken back into the hand. */
export function playCardBack(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "shove", { gain: 0.38, rate: 1.1, vary: 0.05, room: 0.1 });
}

/** New cards dealt at the start of a round. */
export function playCardsDealt(): void {
  pulse("card");
  const ac = ready();
  if (!ac) return;
  sample(ac, "fan", { gain: 0.5, rate: 1, vary: 0.03, room: 0.2 });
  sample(ac, "bell", { gain: 0.1, rate: 1.8, vary: 0, room: 0.5, delay: 0.3 });
}

// --- Small interface moments -----------------------------------------------------

/** Switching between Militia, Orders, Cards and Signals: a leaf of the order book. */
export function playTabTurn(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "page", { gain: 0.2, rate: 1.35, vary: 0.06, room: 0.05 });
}

/** Something taken back: an order struck out, militia lifted off the map. */
export function playUndo(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "cloth", { gain: 0.26, rate: 1.25, vary: 0.06, room: 0.05 });
  sample(ac, "tap", { gain: 0.14, rate: 0.8, vary: 0.05, room: 0.05, delay: 0.04 });
}

/** The table says no: a dull knock, and a double buzz in the hand. */
export function playRefusal(): void {
  pulse("refuse");
  const ac = ready();
  if (!ac) return;
  sample(ac, "thud", { gain: 0.3, rate: 1.2, vary: 0.03, room: 0.05, muffle: 1400 });
  sample(ac, "thud", { gain: 0.22, rate: 1.1, vary: 0.03, room: 0.05, muffle: 1400, delay: 0.11 });
}

let lastTick = 0;
/** One notch of the troop slider. Rises in pitch with the size of the column. */
export function playSliderTick(share: number): void {
  const now = typeof performance !== "undefined" ? performance.now() : 0;
  if (now - lastTick < 45) return;
  lastTick = now;
  pulse("tick");
  const ac = ready();
  if (!ac) return;
  sample(ac, "tap", { gain: 0.14, rate: 1.3 + Math.max(0, Math.min(1, share)) * 0.7, vary: 0.01, room: 0 });
}

/** A new round opens for orders: a drum beat and a far bell. */
export function playRoundOpens(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "thud", { gain: 0.34, rate: 0.7, vary: 0.02, room: 0.45 });
  sample(ac, "thud", { gain: 0.26, rate: 0.7, vary: 0.02, room: 0.45, delay: 0.16 });
  sample(ac, "bell", { gain: 0.08, rate: 1.2, vary: 0, room: 0.6, delay: 0.3, muffle: 3200 });
}

/** A rival seals their orders while you are still thinking. */
export function playRivalSealed(): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "seal", { gain: 0.22, rate: 1.15, vary: 0.04, room: 0.5, muffle: 2200, pan: spread() });
}

/** A sheet or the guide opening or closing. */
export function playSheet(open: boolean): void {
  const ac = ready();
  if (!ac) return;
  sample(ac, "page", { gain: 0.24, rate: open ? 0.9 : 1.15, vary: 0.05, room: 0.1 });
}

// --- Stingers --------------------------------------------------------------------

/** One brass-like note: two detuned saws through a filter that opens and closes. */
function horn(ac: AudioContext, midi: number, at: number, seconds: number, level: number): void {
  if (!masterGain) return;
  const freq = 440 * 2 ** ((midi - 69) / 12);
  const out = ac.createGain();
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 0.8;
  const t0 = ac.currentTime + at;
  filter.frequency.setValueAtTime(freq * 1.2, t0);
  filter.frequency.linearRampToValueAtTime(freq * 4.5, t0 + 0.06);
  filter.frequency.exponentialRampToValueAtTime(freq * 1.6, t0 + seconds);
  out.gain.setValueAtTime(0.0001, t0);
  out.gain.exponentialRampToValueAtTime(level, t0 + 0.035);
  out.gain.setValueAtTime(level * 0.85, t0 + seconds * 0.6);
  out.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
  for (const detune of [-6, 6]) {
    const osc = ac.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = freq;
    osc.detune.value = detune;
    osc.connect(filter);
    osc.start(t0);
    osc.stop(t0 + seconds + 0.05);
  }
  filter.connect(out);
  out.connect(masterGain);
  if (reverbIn) {
    const send = ac.createGain();
    send.gain.value = 0.5;
    out.connect(send);
    send.connect(reverbIn);
  }
}

/** The war is won: a rising call on the horns, a drum under it and a bell on top. */
export function playVictory(): void {
  pulse("victory");
  const ac = ready();
  if (!ac) return;
  // G C E G, then the full chord held.
  const call: readonly [number, number, number][] = [
    [55, 0, 0.2],
    [60, 0.18, 0.2],
    [64, 0.36, 0.2],
    [67, 0.54, 0.9],
  ];
  for (const [note, at, len] of call) horn(ac, note, at, len, 0.11);
  for (const note of [48, 60, 64]) horn(ac, note, 0.54, 0.9, 0.06);
  sample(ac, "thud", { gain: 0.5, rate: 0.6, vary: 0, room: 0.5 });
  sample(ac, "thud", { gain: 0.55, rate: 0.55, vary: 0, room: 0.6, delay: 0.54 });
  sample(ac, "bell", { gain: 0.2, rate: 1.5, vary: 0, room: 0.6, delay: 0.56 });
}

/** The war is lost: two falling notes and a low bell. */
export function playDefeat(): void {
  pulse("defeat");
  const ac = ready();
  if (!ac) return;
  horn(ac, 58, 0, 0.5, 0.08);
  horn(ac, 55, 0.45, 0.6, 0.08);
  horn(ac, 51, 1.0, 1.2, 0.08);
  horn(ac, 43, 1.0, 1.2, 0.05);
  sample(ac, "bell", { gain: 0.2, rate: 0.6, vary: 0, room: 0.7, delay: 1.0, muffle: 2000 });
}

/** A medal, a title or a ring earned: three bright bells going up. */
export function playHonour(): void {
  const ac = ready();
  if (!ac) return;
  [1.5, 1.89, 2.25].forEach((rate, index) => {
    sample(ac, "bell", { gain: 0.16, rate, vary: 0, room: 0.5, delay: 0.9 + index * 0.13 });
  });
}

// --- Dispatch replay -------------------------------------------------------------

/** A column of boots in the snow; bigger columns march longer. */
function playColumn(ac: AudioContext, troops: number): void {
  const steps = Math.min(7, 3 + Math.floor(troops / 3));
  const pan = spread();
  const level = Math.min(0.62, 0.32 + troops * 0.03);
  for (let i = 0; i < steps; i += 1) {
    sample(ac, "step", {
      gain: level * (i === 0 || i === steps - 1 ? 0.8 : 1),
      rate: i % 2 === 0 ? 1 : 0.92,
      vary: 0.06,
      delay: i * 0.15 + Math.random() * 0.02,
      room: 0.18,
      pan: pan + (i % 2 === 0 ? -0.06 : 0.06),
    });
    // A second rank a beat behind once the column is large.
    if (troops >= 5 && i < steps - 1) {
      sample(ac, "step", { gain: level * 0.55, rate: 0.85, vary: 0.08, delay: i * 0.15 + 0.075, room: 0.2, pan: pan * 0.8 });
    }
  }
}

/** Musket fire and, for larger fights, a cannon. Size is the number of troops lost. */
function playBattle(ac: AudioContext, size: number): void {
  pulse("majorBattle");
  const pan = spread();
  const shots = Math.min(6, 2 + Math.floor(size / 2));
  for (let i = 0; i < shots; i += 1) {
    sample(ac, "crunch", {
      gain: 0.28 + Math.random() * 0.12,
      rate: 1.9 + Math.random() * 0.5,
      vary: 0,
      delay: i * 0.07 + Math.random() * 0.05,
      room: 0.45,
      muffle: 5200,
      pan: pan + (Math.random() - 0.5) * 0.5,
    });
  }
  if (size >= 3) {
    sample(ac, "boom", {
      gain: Math.min(0.85, 0.45 + size * 0.04),
      rate: 0.95,
      vary: 0.06,
      delay: 0.05,
      room: 0.6,
      muffle: 2400,
      pan: pan * 0.5,
    });
  }
}

/** Howling wind that swells and fades: a blizzard or the Long Winter. */
function playWind(ac: AudioContext, seconds = 2.6): void {
  if (!masterGain) return;
  const length = Math.floor(ac.sampleRate * seconds);
  const noise = ac.createBuffer(2, length, ac.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = noise.getChannelData(channel);
    // Brown-ish noise: a softer roar than white noise.
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
      data[i] = last * 3.2;
    }
  }
  const now = ac.currentTime;
  const src = ac.createBufferSource();
  src.buffer = noise;

  // The howl: a resonant band that wanders up and down.
  const howl = ac.createBiquadFilter();
  howl.type = "bandpass";
  howl.Q.value = 6;
  howl.frequency.setValueAtTime(380, now);
  howl.frequency.linearRampToValueAtTime(720, now + seconds * 0.35);
  howl.frequency.linearRampToValueAtTime(520, now + seconds * 0.6);
  howl.frequency.linearRampToValueAtTime(880, now + seconds * 0.8);
  howl.frequency.linearRampToValueAtTime(420, now + seconds);
  const howlGain = ac.createGain();
  howlGain.gain.value = 0.9;

  // The body: the low rush of air under it.
  const body = ac.createBiquadFilter();
  body.type = "lowpass";
  body.frequency.value = 900;
  const bodyGain = ac.createGain();
  bodyGain.gain.value = 0.55;

  const env = ac.createGain();
  env.gain.setValueAtTime(0.0001, now);
  env.gain.exponentialRampToValueAtTime(0.5, now + seconds * 0.3);
  env.gain.linearRampToValueAtTime(0.38, now + seconds * 0.65);
  env.gain.exponentialRampToValueAtTime(0.0001, now + seconds);

  src.connect(howl);
  howl.connect(howlGain);
  howlGain.connect(env);
  src.connect(body);
  body.connect(bodyGain);
  bodyGain.connect(env);
  env.connect(masterGain);
  if (reverbIn) {
    const send = ac.createGain();
    send.gain.value = 0.5;
    env.connect(send);
    send.connect(reverbIn);
  }
  src.start(now);
  src.stop(now + seconds + 0.05);
}

/** Ice splitting: a river freezing, or a column crossing it. */
function playIce(ac: AudioContext, delay = 0): void {
  sample(ac, "ice", { gain: 0.4, rate: 0.7, vary: 0.08, delay, room: 0.55, muffle: 6000 });
  sample(ac, "ice", { gain: 0.22, rate: 0.5, vary: 0.08, delay: delay + 0.09, room: 0.6, muffle: 3500 });
}

export interface DispatchCueContext {
  readonly map: MapGraph;
  /** Territories the viewing commander holds when the replay plays. */
  readonly ownedTerritoryIds: readonly TerritoryId[];
  /** The viewing commander, if any, for capture and loss stings. */
  readonly you?: PlayerId | string | null;
}

/**
 * Dispatch timeline cues: boots for marches (with ice on a frozen river), spades for
 * earthworks, militia blocks for reinforcements, musket and cannon fire scaled to the
 * fight, wind for blizzards. Winning or losing ground of your own adds a bell or a thud.
 */
export function playDispatchEvent(event: DispatchEvent, ctx: DispatchCueContext): void {
  const ac = ready();
  switch (event.type) {
    case "EVENT_CARD": {
      if (event.playerId === ctx.you) pulse("card");
      if (!ac) break;
      // The card is turned over, then it speaks for itself.
      const pan = spread();
      sample(ac, "card", { gain: 0.5, rate: 0.95, vary: 0.05, room: 0.3, pan });
      const after = 0.22;
      switch (event.card) {
        case "levy":
          sample(ac, "thud", { gain: 0.3, rate: 0.9, vary: 0.02, room: 0.4, delay: after, pan });
          sample(ac, "thud", { gain: 0.3, rate: 0.9, vary: 0.02, room: 0.4, delay: after + 0.14, pan });
          sample(ac, "place", { gain: 0.3, rate: 1, room: 0.2, delay: after + 0.3, pan });
          break;
        case "bombardment":
          sample(ac, "boom", { gain: 0.5, rate: 0.9, vary: 0.05, room: 0.5, delay: after, pan });
          break;
        case "ambush":
          sample(ac, "crunch", { gain: 0.32, rate: 1.2, vary: 0.08, room: 0.4, delay: after, pan, muffle: 3000 });
          sample(ac, "crunch", { gain: 0.26, rate: 1.3, vary: 0.08, room: 0.4, delay: after + 0.09, pan, muffle: 3000 });
          break;
        case "sappers":
          sample(ac, "dig", { gain: 0.36, rate: 1.1, vary: 0.05, room: 0.25, delay: after, pan });
          sample(ac, "dig", { gain: 0.3, rate: 1.2, vary: 0.05, room: 0.25, delay: after + 0.18, pan });
          break;
        case "redoubt":
          sample(ac, "dig", { gain: 0.36, rate: 0.85, vary: 0.05, room: 0.25, delay: after, pan });
          sample(ac, "thud", { gain: 0.36, rate: 0.85, vary: 0.03, room: 0.3, delay: after + 0.22, pan });
          break;
        case "rearguard":
        case "forced_march":
        case "guides": {
          const quick = event.card === "forced_march" ? 0.07 : 0.11;
          for (let i = 0; i < 4; i += 1) {
            sample(ac, "step", { gain: 0.28, rate: event.card === "guides" ? 1.15 : 1, vary: 0.08, room: 0.2, delay: after + i * quick, pan });
          }
          break;
        }
        case "winter_stores":
          sample(ac, "cloth", { gain: 0.34, rate: 0.9, vary: 0.05, room: 0.2, delay: after, pan });
          sample(ac, "place", { gain: 0.26, rate: 0.8, vary: 0.05, room: 0.2, delay: after + 0.16, pan });
          break;
        case "spies":
          sample(ac, "page", { gain: 0.22, rate: 1.4, vary: 0.05, room: 0.4, delay: after, pan, muffle: 2600 });
          sample(ac, "cloth", { gain: 0.2, rate: 1.3, vary: 0.05, room: 0.3, delay: after + 0.15, pan });
          break;
      }
      break;
    }
    case "EVENT_REINFORCE":
      if (ac) sample(ac, "place", { gain: 0.38, rate: 1, vary: 0.08, room: 0.2, pan: spread() });
      break;
    case "EVENT_ENTRENCH":
      if (ac) {
        const pan = spread();
        sample(ac, "dig", { gain: 0.42, rate: 0.95, vary: 0.06, room: 0.25, pan });
        sample(ac, "dig", { gain: 0.32, rate: 0.85, vary: 0.06, room: 0.25, pan, delay: 0.24 });
      }
      break;
    case "EVENT_MARCH_ARRIVE": {
      if (!ac) break;
      playColumn(ac, event.troopCount);
      const border = findBorder(ctx.map, event.fromId, event.toId);
      if (border?.borderType === "frozen_river") playIce(ac, 0.2);
      break;
    }
    case "EVENT_BORDER_CLASH":
      if (ac) playBattle(ac, event.sideA.losses + event.sideB.losses);
      else pulse("majorBattle");
      break;
    case "EVENT_BATTLE_RESULT": {
      if (!ac) {
        pulse("majorBattle");
        break;
      }
      const lost = event.sides.reduce((sum, side) => sum + side.losses, 0);
      playBattle(ac, lost);
      const you: string | null = ctx.you ?? null;
      if (you !== null) {
        const defendedByYou = event.sides.some((side) => side.fromTerritoryId === null && side.playerId === you);
        if (event.ownerId === you && !defendedByYou) {
          pulse("capture");
          sample(ac, "bell", { gain: 0.24, rate: 1.5, vary: 0, delay: 0.55, room: 0.5 });
        } else if (defendedByYou && event.ownerId !== you) {
          pulse("loss");
          sample(ac, "bell", { gain: 0.2, rate: 0.75, vary: 0, delay: 0.55, room: 0.6, muffle: 2500 });
        }
      }
      break;
    }
    case "EVENT_WEATHER_SHIFT": {
      const freezes = event.activeHazards.filter(
        (hazard) => hazard.kind === "blizzard" || hazard.kind === "long_winter",
      );
      if (freezes.length > 0) {
        if (ac) playWind(ac);
        const owned = new Set(ctx.ownedTerritoryIds);
        const hitsYou = freezes.some((hazard) => hazard.territoryIds.some((id) => owned.has(id)));
        if (hitsYou) pulse("blizzardFreeze");
      }
      if (ac && event.activeHazards.some((hazard) => hazard.kind === "deep_freeze")) playIce(ac, 0.3);
      break;
    }
    default:
      break;
  }
}
