/**
 * The score and the weather bed. Everything here is synthesised in the browser, so there
 * are no tracks to license or download.
 *
 * The score is a run of songs, each written on the spot from the date and how many songs
 * have already played today, so no two in a day are the same piece. A song has its own key,
 * mode, metre, tempo, chord progressions, themes and lead instrument, and runs for about
 * five minutes: an introduction, a theme, a second theme, a quiet middle and a return.
 *
 * Every song is played by the same layers. A mood sets how loud each layer is, so moving
 * from planning into the replay tightens the music (fife, field drum, low strings) instead
 * of cutting to another piece.
 *
 * The wind is a separate bed that rises with the weather on the board. It follows the
 * sound switch; the score has its own switch, saved under `frost-music`.
 */

import { audioBus, effectsBus, isMuted } from "./feedback";

export type Mood = "menu" | "planning" | "replay" | "victory" | "defeat";

const MUSIC_KEY = "frost-music";
const SONG_KEY = "frost-song";
const MUSIC_LEVEL = 0.42;
/** Seconds of wind alone between two songs. */
const SONG_GAP = 8;

type Layer = "pad" | "bass" | "lead" | "arp" | "perc" | "fife" | "drum" | "low";
const LAYERS: readonly Layer[] = ["pad", "bass", "lead", "arp", "perc", "fife", "drum", "low"];

const MIX: Record<Mood, Record<Layer, number>> = {
  menu: { pad: 0.9, bass: 0.6, lead: 0.8, arp: 0.6, perc: 0.5, fife: 0, drum: 0, low: 0 },
  planning: { pad: 0.75, bass: 0.7, lead: 1, arp: 0.8, perc: 0.7, fife: 0, drum: 0, low: 0 },
  replay: { pad: 1, bass: 1, lead: 0.2, arp: 0.3, perc: 0, fife: 0.9, drum: 1, low: 1 },
  victory: { pad: 1, bass: 0.8, lead: 0.9, arp: 0.8, perc: 0.6, fife: 0.5, drum: 0, low: 0 },
  defeat: { pad: 0.7, bass: 0.5, lead: 0.25, arp: 0.2, perc: 0, fife: 0, drum: 0, low: 0 },
};

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// --- Composition -----------------------------------------------------------------

type Voice = "pluck" | "bells" | "flute" | "cello" | "fiddle" | "fife";

interface Chord {
  /** MIDI note of the root, G2 to F sharp 3. */
  readonly root: number;
  /** Semitones from the root to the third: 3 or 4. */
  readonly third: number;
  /** Pitch classes the melody may use over this chord. */
  readonly scale: readonly number[];
}

interface MotifNote {
  /** Eighth-note slot in the bar. */
  readonly slot: number;
  /** Scale steps above the chord root. */
  readonly step: number;
}

interface Bar {
  readonly chord: Chord;
  readonly notes: readonly MotifNote[];
  /** The last bar of a sentence: one long note. */
  readonly closing: boolean;
  readonly voice: Voice | null;
  /** A second voice a third above the melody. */
  readonly harmony: boolean;
  /** Harp figure under the melody: none, quarters or eighths. */
  readonly arp: 0 | 1 | 2;
}

export interface Song {
  /** Seconds per beat. */
  readonly beat: number;
  readonly beats: 3 | 4;
  /** Pitch class of the home note. */
  readonly tonic: number;
  readonly bars: readonly Bar[];
  /** The bed under the tune: held strings, short bowed chords, a bare drone, or nothing. */
  readonly pad: "sustain" | "pulse" | "drone" | "none";
  readonly bass: "sustain" | "pulse" | "none";
  /** Percussion heard while planning: a soft field drum, a hand drum, or none. */
  readonly perc: "march" | "frame" | "none";
  /** Evens out the loudness of full and bare styles. */
  readonly gain: number;
  readonly arpPattern: readonly number[];
  /** Field-drum levels, one per sixteenth of a bar. */
  readonly cadence: readonly number[];
  /** How open the string filter is: below 1 is darker. */
  readonly brightness: number;
  readonly seconds: number;
  /** For the level check: what was chosen. */
  readonly label: string;
}

/** Degree 14 is the dominant with its third raised, as minor keys borrow it. */
const RAISED = 14;

interface Mode {
  readonly name: string;
  readonly steps: readonly number[];
  /** Four-bar cells that start at home, start elsewhere, and come to rest. */
  readonly home: readonly (readonly number[])[];
  readonly away: readonly (readonly number[])[];
  readonly close: readonly (readonly number[])[];
  /** The two chords before the last tonic. */
  readonly ending: readonly [number, number];
}

const AEOLIAN: Mode = {
  name: "minor",
  steps: [0, 2, 3, 5, 7, 8, 10],
  home: [[0, 5, 2, 6], [0, 3, 6, 2], [0, 6, 5, 6], [0, 0, 5, 6], [0, 2, 3, 0]],
  away: [[2, 6, 3, 0], [5, 2, 6, 0], [3, 0, 5, 2], [5, 6, 2, 2], [2, 3, 5, 6]],
  close: [[0, 3, 5, RAISED], [5, 3, 0, RAISED], [5, 6, 0, 0], [3, 6, 0, RAISED], [3, 5, RAISED, 0]],
  ending: [5, RAISED],
};
const DORIAN: Mode = {
  name: "dorian",
  steps: [0, 2, 3, 5, 7, 9, 10],
  home: [[0, 3, 0, 6], [0, 6, 3, 0], [0, 2, 3, 0], [0, 0, 6, 3]],
  away: [[3, 0, 6, 0], [2, 6, 3, 3], [6, 3, 0, 0], [3, 6, 2, 3]],
  close: [[0, 3, 6, 0], [2, 3, 4, 0], [6, 3, 0, 0], [3, 6, 0, RAISED]],
  ending: [6, 3],
};
const MAJOR: Mode = {
  name: "major",
  steps: [0, 2, 4, 5, 7, 9, 11],
  home: [[0, 4, 5, 3], [0, 3, 0, 4], [0, 5, 3, 4], [0, 2, 3, 4], [0, 0, 3, 3]],
  away: [[3, 0, 4, 5], [5, 3, 0, 4], [3, 4, 2, 5], [1, 4, 0, 5], [5, 2, 3, 0]],
  close: [[3, 4, 0, 0], [1, 4, 0, 0], [3, 0, 4, 4], [5, 3, 4, 0]],
  ending: [3, 4],
};
const MIXOLYDIAN: Mode = {
  name: "mixolydian",
  steps: [0, 2, 4, 5, 7, 9, 10],
  home: [[0, 6, 3, 0], [0, 3, 6, 0], [0, 4, 3, 0], [0, 0, 6, 6]],
  away: [[3, 0, 6, 3], [6, 3, 0, 0], [5, 3, 6, 0], [3, 6, 5, 3]],
  close: [[3, 6, 0, 0], [6, 3, 0, 0], [0, 6, 3, 0], [5, 3, 6, 6]],
  ending: [3, 6],
};

/**
 * A style is a kind of piece: who plays, how fast, and what sits under the tune. Songs take
 * the styles in turn, so two in a row are never the same kind.
 */
interface Style {
  readonly name: string;
  readonly beats: readonly (3 | 4)[];
  readonly bpm: readonly [number, number];
  readonly modes: readonly Mode[];
  readonly leads: readonly Voice[];
  readonly seconds: readonly Voice[];
  readonly pad: Song["pad"];
  readonly bass: Song["bass"];
  readonly perc: Song["perc"];
  readonly rhythm: "calm" | "run" | "march" | "sparse";
  /** Harp figure: changing by section, always running, light, or absent. */
  readonly arp: "varied" | "full" | "light" | "none";
  readonly gain: number;
}

const STYLES: readonly Style[] = [
  { name: "hymn", beats: [4, 4, 3], bpm: [58, 76], modes: [AEOLIAN, DORIAN, MAJOR], leads: ["pluck", "flute", "cello", "bells"], seconds: ["pluck", "flute", "cello", "bells"], pad: "sustain", bass: "sustain", perc: "none", rhythm: "calm", arp: "varied", gain: 1 },
  { name: "march", beats: [4], bpm: [100, 114], modes: [MAJOR, MIXOLYDIAN, DORIAN], leads: ["fife", "fiddle"], seconds: ["fiddle", "flute", "fife"], pad: "none", bass: "pulse", perc: "march", rhythm: "march", arp: "none", gain: 1.35 },
  { name: "ballad", beats: [4], bpm: [76, 92], modes: [AEOLIAN, DORIAN, MIXOLYDIAN], leads: ["pluck", "cello"], seconds: ["flute", "cello", "pluck"], pad: "none", bass: "pulse", perc: "none", rhythm: "calm", arp: "full", gain: 1.3 },
  { name: "reel", beats: [4], bpm: [104, 120], modes: [DORIAN, MIXOLYDIAN, MAJOR, AEOLIAN], leads: ["fiddle", "fife"], seconds: ["fife", "fiddle", "pluck"], pad: "drone", bass: "pulse", perc: "frame", rhythm: "run", arp: "light", gain: 1.25 },
  { name: "music box", beats: [3, 4], bpm: [72, 90], modes: [MAJOR, AEOLIAN], leads: ["bells"], seconds: ["bells", "pluck"], pad: "none", bass: "none", perc: "none", rhythm: "calm", arp: "full", gain: 2.6 },
  { name: "waltz", beats: [3], bpm: [100, 122], modes: [MAJOR, AEOLIAN, DORIAN], leads: ["fiddle", "flute", "bells"], seconds: ["cello", "flute", "pluck"], pad: "pulse", bass: "pulse", perc: "none", rhythm: "calm", arp: "none", gain: 1.7 },
  { name: "lament", beats: [4, 3], bpm: [52, 64], modes: [AEOLIAN, DORIAN], leads: ["cello", "flute"], seconds: ["flute", "cello", "pluck"], pad: "drone", bass: "none", perc: "none", rhythm: "sparse", arp: "light", gain: 1.4 },
];
const TONICS: readonly number[] = [2, 4, 7, 9, 0, 5, 11];

const RHYTHMS_4: readonly (readonly number[])[] = [
  [0, 3, 6], [0, 2, 6], [2, 4, 7], [0, 4], [4, 6, 7], [0, 3, 4, 6], [0], [1, 2, 4], [0, 2, 4, 6], [0, 6, 7],
];
const RHYTHMS_3: readonly (readonly number[])[] = [
  [0, 2, 4], [0, 3], [0, 4, 5], [0], [2, 4], [0, 2, 3, 4], [0, 1, 2, 4], [0, 4],
];
const RHYTHMS: Record<Style["rhythm"], Record<3 | 4, readonly (readonly number[])[]>> = {
  calm: { 3: RHYTHMS_3, 4: RHYTHMS_4 },
  run: {
    3: [[0, 1, 2, 3, 4, 5], [0, 2, 3, 4, 5], [0, 1, 2, 4], [0, 2, 4, 5]],
    4: [[0, 1, 2, 3, 4, 5, 6, 7], [0, 2, 3, 4, 6, 7], [0, 1, 2, 4, 5, 6], [0, 2, 4, 5, 6, 7], [0, 3, 4, 6, 7], [0, 1, 2, 3, 4, 6]],
  },
  march: {
    3: RHYTHMS_3,
    4: [[0, 3, 4, 6], [0, 2, 4, 6], [0, 4, 6, 7], [0, 2, 3, 4, 6], [0, 3, 4, 7], [0, 4]],
  },
  sparse: {
    3: [[0], [0, 4], [0, 2], [0, 3]],
    4: [[0], [0, 4], [0, 6], [2, 6], [0, 3, 6]],
  },
};
const CHORD_STEPS = [0, 2, 4, 7, 9];
const ARP_PATTERNS: readonly (readonly number[])[] = [
  [0, 1, 2, 1], [0, 2, 1, 2], [0, 1, 2, 3], [2, 1, 0, 1], [0, 2, 3, 2],
];
const CADENCES_4: readonly (readonly number[])[] = [
  [1, 0, 0, 0.45, 0.8, 0, 0, 0.45, 1, 0, 0.4, 0.5, 0.8, 0.3, 0.5, 0.6],
  [1, 0, 0.4, 0.5, 0.8, 0, 0.5, 0, 1, 0, 0.4, 0.5, 0.8, 0.4, 0.6, 0.5],
  [1, 0, 0, 0, 0.8, 0, 0.4, 0.5, 1, 0, 0, 0.45, 0.8, 0.5, 0.4, 0.6],
];
const CADENCES_3: readonly (readonly number[])[] = [
  [1, 0, 0, 0.45, 0.7, 0, 0.4, 0.5, 0.8, 0.3, 0.5, 0.6],
  [1, 0, 0.4, 0.5, 0.7, 0, 0, 0.4, 0.8, 0.4, 0.5, 0.6],
];

/** A repeatable random stream from a piece of text. */
function seeded(text: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function chordFor(tonic: number, mode: Mode, degree: number): Chord {
  const raised = degree === RAISED;
  const d = raised ? 4 : degree;
  const scale = mode.steps.map((step) => (tonic + step) % 12);
  if (raised) scale[6] = (tonic + 11) % 12;
  const third = raised ? 4 : (mode.steps[(d + 2) % 7]! - mode.steps[d]! + 12) % 12;
  let root = 36 + ((tonic + mode.steps[d]!) % 12);
  while (root < 43) root += 12;
  return { root, third, scale };
}

/**
 * Write the song for a given day and place in that day's running order. The same pair
 * always gives the same song; neighbours differ in key, mode and lead instrument.
 */
export function composeSong(day: string, n: number): Song {
  const rng = seeded(`${day}#${n}`);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
  const k = Math.floor(seeded(day)() * 420) + n;

  const style = STYLES[(k * 3) % STYLES.length]!;
  const tonic = TONICS[(k * 3 + Math.floor(k / TONICS.length)) % TONICS.length]!;
  const mode = pick(style.modes);
  const lead = pick(style.leads);
  const others = style.seconds.filter((voice) => voice !== lead);
  const second = others.length > 0 ? pick(others) : lead;
  const beats = pick(style.beats);
  // A waltz counts its beats faster than a piece in four at the same pace.
  const bpm = (style.bpm[0] + rng() * (style.bpm[1] - style.bpm[0])) * (beats === 3 && style.beats.includes(4) ? 1.3 : 1);
  const beat = 60 / bpm;
  const slots = beats * 2;
  const rhythms = RHYTHMS[style.rhythm][beats];

  /** A two-bar idea: a rhythm for each bar and a line that walks by step between chord tones. */
  const motif = (): MotifNote[][] => {
    let step = pick([2, 4, 7]);
    const bars: MotifNote[][] = [];
    for (let bar = 0; bar < 2; bar += 1) {
      const rhythm = bar === 1 && rng() < 0.35 ? [0] : pick(rhythms);
      const notes: MotifNote[] = [];
      for (const slot of rhythm) {
        step = Math.max(0, Math.min(9, step + pick([-2, -1, -1, 1, 1, 2])));
        if (slot % (beats === 3 ? slots : 4) === 0) {
          step = CHORD_STEPS.reduce((best, tone) => (Math.abs(tone - step) < Math.abs(best - step) ? tone : best));
        }
        notes.push({ slot, step });
      }
      bars.push(notes);
    }
    return bars;
  };

  // A section lasts most of a minute however short the bars are.
  const sentences = Math.max(2, Math.min(6, Math.round(50 / (8 * beat * beats))));
  const progression = (kind: "A" | "B" | "C", count: number): number[] => {
    const degrees: number[] = [];
    for (let s = 0; s < count; s += 1) {
      const last = s === count - 1;
      if (kind === "A") degrees.push(...pick(mode.home), ...(last || rng() < 0.4 ? pick(mode.close) : pick(mode.home)));
      else if (kind === "B") degrees.push(...pick(mode.away), ...pick(mode.close));
      else degrees.push(...pick(mode.away), ...pick(last ? mode.close : mode.away));
    }
    return degrees;
  };
  const progA = progression("A", sentences);
  const progB = progression("B", sentences);
  const progC = progression("C", Math.max(1, Math.floor(sentences / 2)));
  const themeA = [motif(), motif(), motif()] as const;
  const themeB = [motif(), motif(), motif()] as const;
  // With no strings underneath, the middle keeps a tune going rather than falling silent.
  const themeC = style.pad === "sustain" || style.pad === "drone" ? null : ([motif(), motif(), motif()] as const);

  const bars: Bar[] = [];
  const section = (
    degrees: readonly number[],
    theme: readonly [MotifNote[][], MotifNote[][], MotifNote[][]] | null,
    voice: Voice | null,
    arp: 0 | 1 | 2,
    harmony = false,
  ): void => {
    degrees.forEach((degree, i) => {
      const sentence = Math.floor(i / 8);
      const closing = i % 8 === 7;
      const phrase = Math.floor((i % 8) / 2);
      // A A B A over eight bars; the last bar of each sentence rests on one note.
      const idea = theme ? (phrase === 2 ? theme[1 + (sentence % 2)]! : theme[0]) : null;
      const notes: readonly MotifNote[] = !idea ? [] : closing ? [{ slot: 0, step: sentence % 2 ? 7 : 4 }] : idea[i % 2]!;
      bars.push({ chord: chordFor(tonic, mode, degree), notes, closing, voice: theme ? voice : null, harmony, arp });
    });
  };

  const busy = rng() < 0.5;
  // Harp figure for each of the seven sections, from the introduction to the last return.
  const arps: readonly (0 | 1 | 2)[] =
    style.arp === "none"
      ? [0, 0, 0, 0, 0, 0, 0]
      : style.arp === "full"
        ? [2, 2, 2, 2, 1, 2, 2]
        : style.arp === "light"
          ? [1, 0, 1, 1, 1, 0, 1]
          : [1, busy ? 1 : 0, 2, busy ? 2 : 1, busy ? 1 : 2, 1, 2];
  section(progA.slice(0, 4), null, null, arps[0]!);
  section(progA, themeA, lead, arps[1]!);
  section(progB, themeB, second, arps[2]!);
  section(progA, themeA, lead, arps[3]!);
  section(progC, themeC, second, arps[4]!);
  section(progB, themeB, second, arps[5]!, true);
  section(progA, themeA, lead, arps[6]!, true);
  // The way out: two bars of the theme, then home.
  section([mode.ending[0], mode.ending[1]], themeA, lead, arps[0]!);
  bars.push({ chord: chordFor(tonic, mode, 0), notes: [{ slot: 0, step: 7 }], closing: true, voice: lead, harmony: true, arp: arps[0]! });
  bars.push({ chord: chordFor(tonic, mode, 0), notes: [], closing: true, voice: null, harmony: false, arp: 0 });

  return {
    beat,
    beats,
    tonic,
    bars,
    pad: style.pad,
    bass: style.bass === "sustain" && rng() < 0.4 ? "pulse" : style.bass,
    perc: style.perc,
    gain: style.gain,
    arpPattern: pick(ARP_PATTERNS),
    cadence: pick(beats === 3 ? CADENCES_3 : CADENCES_4),
    brightness: 0.8 + rng() * 0.45,
    seconds: bars.length * beat * beats,
    label: `${style.name}: ${mode.name} on ${tonic}, ${beats}/4 at ${Math.round(bpm)}, ${lead} then ${second}`,
  };
}

/**
 * The instruments, bound to one audio context. It only ever schedules ahead from a given
 * time, so the same code plays live and renders offline for level checks.
 */
export class Score {
  readonly out: GainNode;
  private readonly layers: Record<Layer, GainNode>;
  private readonly hall: GainNode;
  private readonly noise: AudioBuffer;
  private readonly ac: BaseAudioContext;
  /** Per-song level, so a bare music box and a full hymn sit at the same loudness. */
  private readonly trim: GainNode;

  constructor(ac: BaseAudioContext, destination: AudioNode) {
    this.ac = ac;
    this.out = ac.createGain();
    this.out.connect(destination);
    this.trim = ac.createGain();
    this.trim.connect(this.out);

    const convolver = ac.createConvolver();
    convolver.buffer = hallImpulse(ac);
    const wet = ac.createGain();
    wet.gain.value = 0.55;
    this.hall = ac.createGain();
    this.hall.connect(convolver);
    convolver.connect(wet);
    wet.connect(this.trim);

    const make = (to: AudioNode): GainNode => {
      const gain = ac.createGain();
      gain.gain.value = 0;
      gain.connect(to);
      return gain;
    };
    // The replay's fife, drum and low strings are the same in every song, so they skip the trim.
    const t = this.trim;
    this.layers = { pad: make(t), bass: make(t), lead: make(t), arp: make(t), perc: make(t), fife: make(this.out), drum: make(this.out), low: make(this.out) };

    const length = Math.floor(ac.sampleRate * 0.4);
    this.noise = ac.createBuffer(1, length, ac.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  }

  /** Move every layer toward a mood's mix. `seconds` is roughly how long the change takes. */
  mix(mood: Mood, at: number, seconds = 1.2): void {
    for (const layer of LAYERS) {
      this.layers[layer].gain.setTargetAtTime(MIX[mood][layer], at, seconds / 3);
    }
  }

  private send(node: AudioNode, amount: number): void {
    const send = this.ac.createGain();
    send.gain.value = amount;
    node.connect(send);
    send.connect(this.hall);
  }

  /** One bar of every layer of a song, starting at `at`. */
  bar(song: Song, index: number, at: number): void {
    const bar = song.bars[index];
    if (!bar) return;
    const length = song.beat * song.beats;
    this.trim.gain.setValueAtTime(song.gain, Math.max(0, at - 0.05));
    const { root, third } = bar.chord;
    if (song.pad === "sustain") {
      this.strings([root, root + 7, root + 12, root + 12 + third], at, length, song.brightness, 0.11, 1.6);
    } else if (song.pad === "drone") {
      this.strings([root, root + 7], at, length, song.brightness * 0.8, 0.09, 1.2);
    } else if (song.pad === "pulse") {
      // Oom-pah: the bass takes the first beat, the strings answer on the others.
      for (let beat = 1; beat < song.beats; beat += 1) {
        this.strings([root + 7, root + 12, root + 12 + third], at + beat * song.beat, song.beat * 0.45, song.brightness * 1.3, 0.1, 0.25);
      }
    }
    if (song.bass === "pulse") {
      this.bassNote(root, at, song.beat * (song.beats === 3 ? 1.1 : 1.7));
      if (song.beats === 4) this.bassNote(root + 7, at + song.beat * 2, song.beat * 1.7);
    } else if (song.bass === "sustain") {
      this.bassNote(root, at, length);
    }
    this.percussion(song, index, at);
    this.melody(song, bar, at);
    this.arpeggio(song, bar, at);
    this.drums(song, index, at);
    this.lowStrings(song, bar.chord, at);
  }

  private strings(notes: readonly number[], at: number, length: number, brightness: number, level: number, release: number): void {
    const ac = this.ac;
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.4;
    filter.frequency.setValueAtTime(520 * brightness, at);
    filter.frequency.linearRampToValueAtTime(1150 * brightness, at + length * 0.6);
    filter.frequency.linearRampToValueAtTime(700 * brightness, at + length + release);
    const rise = Math.min(1.1, length * 0.4);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(level, at + rise);
    env.gain.setValueAtTime(level, at + Math.max(rise, length - 0.2));
    env.gain.linearRampToValueAtTime(0.0001, at + length + release);
    filter.connect(env);
    env.connect(this.layers.pad);
    this.send(env, 0.5);
    for (const note of notes) {
      for (const cents of [-7, 6]) {
        const osc = ac.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = hz(note);
        osc.detune.value = cents;
        osc.connect(filter);
        osc.start(at);
        osc.stop(at + length + release + 0.1);
      }
    }
  }

  private bassNote(root: number, at: number, length: number): void {
    const ac = this.ac;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(0.2, at + 0.2);
    env.gain.setValueAtTime(0.2, at + Math.max(0.21, length - 0.4));
    env.gain.linearRampToValueAtTime(0.0001, at + length + 0.3);
    env.connect(this.layers.bass);
    for (const [type, octave, level] of [
      ["sine", -12, 1],
      ["triangle", 0, 0.35],
    ] as const) {
      const osc = ac.createOscillator();
      osc.type = type;
      osc.frequency.value = hz(root + octave);
      const gain = ac.createGain();
      gain.gain.value = level;
      osc.connect(gain);
      gain.connect(env);
      osc.start(at);
      osc.stop(at + length + 0.4);
    }
  }

  private melody(song: Song, bar: Bar, at: number): void {
    if (!bar.voice || bar.notes.length === 0) return;
    const tones: number[] = [];
    for (let midi = 52; midi <= 96; midi += 1) {
      if (bar.chord.scale.includes(midi % 12)) tones.push(midi);
    }
    // The chord root, lifted to sit around middle C and above.
    let base = bar.chord.root + 12;
    while (base < 57) base += 12;
    const origin = tones.indexOf(base);
    if (origin < 0) return;
    const half = song.beat / 2;
    const length = song.beat * song.beats;
    bar.notes.forEach((note, i) => {
      const start = at + note.slot * half;
      const nextSlot = bar.notes[i + 1]?.slot ?? song.beats * 2;
      const held = bar.closing ? length * 0.9 : Math.min(song.beat * 1.5, (nextSlot - note.slot) * half);
      const level = bar.closing || note.slot === 0 ? 1 : note.slot % 4 === 0 ? 0.95 : 0.75;
      const midi = tones[Math.min(tones.length - 1, origin + note.step)]!;
      this.sing(bar.voice!, midi, start, held, level);
      if (bar.harmony) {
        const above = tones[Math.min(tones.length - 1, origin + note.step + 2)]!;
        this.sing(bar.voice!, above, start, held, level * 0.5);
      }
      // The fife doubles the tune an octave up; it is only heard in the replay.
      this.fife(midi + 12, start, held);
    });
  }

  /** One melody note on the given lead instrument. */
  private sing(voice: Voice, midi: number, at: number, held: number, level: number): void {
    const out = this.layers.lead;
    if (voice === "pluck") this.pluck(midi, at, 0.15 * level, out);
    else if (voice === "bells") this.bells(midi + 12, at, 0.11 * level, out);
    else if (voice === "flute") this.fife(midi, at, held, out, 1.5 * level);
    else if (voice === "fife") this.fife(midi + 12, at, held, out, 1.2 * level);
    else if (voice === "fiddle") this.cello(midi, at, held, 0.07 * level, out, 2.2);
    else this.cello(midi - 12, at, held, 0.1 * level, out, 1);
  }

  /** A harp figure on the chord tones. */
  private arpeggio(song: Song, bar: Bar, at: number): void {
    if (bar.arp === 0) return;
    const root = bar.chord.root + 12;
    const tones = [root, root + bar.chord.third, root + 7, root + 12];
    const stride = bar.arp === 2 ? 1 : 2;
    for (let slot = 0; slot < song.beats * 2; slot += stride) {
      const tone = tones[song.arpPattern[(slot / stride) % song.arpPattern.length]!]!;
      this.pluck(tone, at + slot * (song.beat / 2), slot === 0 ? 0.06 : 0.045, this.layers.arp);
    }
  }

  /** A music box: a pure tone with a high, quick-fading ring. */
  private bells(midi: number, at: number, level: number, destination: AudioNode): void {
    const ac = this.ac;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(level, at + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 1.9);
    env.connect(destination);
    this.send(env, 0.8);
    for (const [ratio, gain, life] of [
      [1, 1, 1.9],
      [4, 0.16, 0.5],
      [6.27, 0.05, 0.25],
    ] as const) {
      const osc = ac.createOscillator();
      osc.type = "sine";
      osc.frequency.value = hz(midi) * ratio;
      const g = ac.createGain();
      g.gain.setValueAtTime(gain, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + life);
      osc.connect(g);
      g.connect(env);
      osc.start(at);
      osc.stop(at + life + 0.05);
    }
  }

  /** A bowed string: a slow attack, a dark filter and a late vibrato. */
  private cello(midi: number, at: number, held: number, level: number, destination: AudioNode, open: number): void {
    const ac = this.ac;
    const end = at + Math.max(0.16, held);
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(700 * open, at);
    filter.frequency.linearRampToValueAtTime(1500 * open, at + Math.min(0.15, held * 0.5));
    filter.frequency.linearRampToValueAtTime(1000 * open, end);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    const attack = Math.min(0.09, held * 0.4);
    env.gain.linearRampToValueAtTime(level, at + attack);
    env.gain.setValueAtTime(level * 0.9, Math.max(at + attack + 0.01, end - 0.1));
    env.gain.linearRampToValueAtTime(0.0001, end + 0.22);
    filter.connect(env);
    env.connect(destination);
    this.send(env, 0.55);
    const vibrato = ac.createOscillator();
    vibrato.frequency.value = 5;
    const depth = ac.createGain();
    depth.gain.setValueAtTime(0, at);
    depth.gain.linearRampToValueAtTime(hz(midi) * 0.005, at + 0.5);
    vibrato.connect(depth);
    vibrato.start(at);
    vibrato.stop(end + 0.3);
    for (const cents of [-4, 4]) {
      const osc = ac.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = hz(midi);
      osc.detune.value = cents;
      depth.connect(osc.frequency);
      osc.connect(filter);
      osc.start(at);
      osc.stop(end + 0.3);
    }
  }

  /** What keeps time while planning: a soft field drum for a march, a hand drum for a reel. */
  private percussion(song: Song, index: number, at: number): void {
    const out = this.layers.perc;
    if (song.perc === "march") {
      const sixteenth = song.beat / 4;
      song.cadence.forEach((level, slot) => {
        if (level > 0) this.snare(at + slot * sixteenth, level * 0.5, out);
      });
      this.bassDrum(at, 0.5, out);
    } else if (song.perc === "frame") {
      const pattern = index % 4 === 3 ? [1, 0.4, 0.6, 0.5, 0.9, 0.5, 0.7, 0.6] : [1, 0, 0.5, 0.45, 0.85, 0, 0.55, 0.4];
      pattern.forEach((level, slot) => {
        if (level > 0) this.thump(at + slot * (song.beat / 2), level, out);
      });
    }
  }

  /** A hand drum: a short, dry, tuned knock. */
  private thump(at: number, level: number, destination: AudioNode): void {
    const ac = this.ac;
    const osc = ac.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(150, at);
    osc.frequency.exponentialRampToValueAtTime(84, at + 0.12);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(0.3 * level, at + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
    osc.connect(env);
    env.connect(destination);
    this.send(env, 0.12);
    osc.start(at);
    osc.stop(at + 0.22);
  }

  /** A field-drum cadence in sixteenths, with a roll into every fourth bar. */
  private drums(song: Song, index: number, at: number): void {
    const sixteenth = song.beat / 4;
    const rolling = index % 4 === 3;
    const rollFrom = song.cadence.length - 4;
    song.cadence.forEach((level, slot) => {
      if (rolling && slot >= rollFrom) return;
      if (level > 0) this.snare(at + slot * sixteenth, level);
    });
    if (rolling) {
      for (let i = 0; i < 8; i += 1) this.snare(at + rollFrom * sixteenth + i * (sixteenth / 2), 0.3 + i * 0.09);
    }
    this.bassDrum(at, 1);
    if (song.beats === 4) this.bassDrum(at + song.beat * 2, 0.8);
  }

  /** Low strings marking time in eighths: root, root, fifth. */
  private lowStrings(song: Song, chord: Chord, at: number): void {
    const ac = this.ac;
    const figure = song.beats === 3 ? [0, 0, 7, 0, 7, 12] : [0, 0, 7, 0, 0, 7, 12, 7];
    figure.forEach((interval, slot) => {
      const start = at + slot * (song.beat / 2);
      const osc = ac.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = hz(chord.root - 12 + interval);
      const filter = ac.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(900, start);
      filter.frequency.exponentialRampToValueAtTime(260, start + 0.22);
      const env = ac.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(slot === 0 ? 0.3 : 0.21, start + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, start + 0.27);
      osc.connect(filter);
      filter.connect(env);
      env.connect(this.layers.low);
      this.send(env, 0.2);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  private pluck(midi: number, at: number, level: number, destination: AudioNode): void {
    const ac = this.ac;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(level, at + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 2.2);
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(4200, at);
    filter.frequency.exponentialRampToValueAtTime(900, at + 1.2);
    filter.connect(env);
    env.connect(destination);
    this.send(env, 0.7);
    for (const [type, ratio, gain] of [
      ["triangle", 1, 1],
      ["sine", 2, 0.28],
      ["sine", 3, 0.08],
    ] as const) {
      const osc = ac.createOscillator();
      osc.type = type;
      osc.frequency.value = hz(midi) * ratio;
      const g = ac.createGain();
      g.gain.value = gain;
      osc.connect(g);
      g.connect(filter);
      osc.start(at);
      osc.stop(at + 2.3);
    }
  }

  /** A wooden fife: a near-pure tone with breath on the attack and a late, shallow vibrato. */
  private fife(midi: number, at: number, held: number, destination: AudioNode = this.layers.fife, level = 1): void {
    const ac = this.ac;
    const end = at + held;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(0.085 * level, at + 0.04);
    env.gain.setValueAtTime(0.075 * level, Math.max(at + 0.05, end - 0.06));
    env.gain.linearRampToValueAtTime(0.0001, end + 0.05);
    env.connect(destination);
    this.send(env, 0.45);

    const osc = ac.createOscillator();
    osc.type = "sine";
    osc.frequency.value = hz(midi);
    const overtone = ac.createOscillator();
    overtone.type = "sine";
    overtone.frequency.value = hz(midi) * 2;
    const overtoneGain = ac.createGain();
    overtoneGain.gain.value = 0.22;
    const vibrato = ac.createOscillator();
    vibrato.frequency.value = 5.4;
    const depth = ac.createGain();
    depth.gain.setValueAtTime(0, at);
    depth.gain.linearRampToValueAtTime(hz(midi) * 0.006, at + Math.min(0.5, held));
    vibrato.connect(depth);
    depth.connect(osc.frequency);
    osc.connect(env);
    overtone.connect(overtoneGain);
    overtoneGain.connect(env);

    const breath = ac.createBufferSource();
    breath.buffer = this.noise;
    const breathFilter = ac.createBiquadFilter();
    breathFilter.type = "bandpass";
    breathFilter.frequency.value = hz(midi) * 2;
    breathFilter.Q.value = 2;
    const breathGain = ac.createGain();
    breathGain.gain.setValueAtTime(0.5, at);
    breathGain.gain.exponentialRampToValueAtTime(0.02, at + 0.12);
    breath.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(env);

    for (const node of [osc, overtone, vibrato]) {
      node.start(at);
      node.stop(end + 0.08);
    }
    breath.start(at);
    breath.stop(at + 0.2);
  }

  private snare(at: number, level: number, destination: AudioNode = this.layers.drum): void {
    const ac = this.ac;
    const src = ac.createBufferSource();
    src.buffer = this.noise;
    const high = ac.createBiquadFilter();
    high.type = "highpass";
    high.frequency.value = 900;
    const band = ac.createBiquadFilter();
    band.type = "peaking";
    band.frequency.value = 2300;
    band.gain.value = 6;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.42 * level, at);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.13);
    src.connect(high);
    high.connect(band);
    band.connect(env);
    env.connect(destination);
    this.send(env, 0.25);
    src.start(at, Math.random() * 0.2);
    src.stop(at + 0.15);

    // The shell under the wires.
    const shell = ac.createOscillator();
    shell.type = "triangle";
    shell.frequency.setValueAtTime(200, at);
    shell.frequency.exponentialRampToValueAtTime(150, at + 0.07);
    const shellEnv = ac.createGain();
    shellEnv.gain.setValueAtTime(0.22 * level, at);
    shellEnv.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
    shell.connect(shellEnv);
    shellEnv.connect(destination);
    shell.start(at);
    shell.stop(at + 0.1);
  }

  private bassDrum(at: number, level: number, destination: AudioNode = this.layers.drum): void {
    const ac = this.ac;
    const osc = ac.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(92, at);
    osc.frequency.exponentialRampToValueAtTime(44, at + 0.22);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(0.6 * level, at + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    osc.connect(env);
    env.connect(destination);
    this.send(env, 0.2);
    osc.start(at);
    osc.stop(at + 0.55);
  }

  /** A short brass figure over the score: rising and major for a win, falling for a loss. */
  sting(kind: "victory" | "defeat", at: number, shift = 0): void {
    const ac = this.ac;
    const notes =
      kind === "victory"
        ? [
            { midi: 62, start: 0, held: 0.3 },
            { midi: 66, start: 0.22, held: 0.3 },
            { midi: 69, start: 0.44, held: 0.3 },
            { midi: 74, start: 0.66, held: 2.6 },
            { midi: 69, start: 0.66, held: 2.6 },
            { midi: 62, start: 0.66, held: 2.6 },
          ]
        : [
            { midi: 50, start: 0, held: 0.9 },
            { midi: 48, start: 0.8, held: 0.9 },
            { midi: 46, start: 1.6, held: 0.9 },
            { midi: 45, start: 2.4, held: 2.4 },
          ];
    for (const note of notes) {
      const start = at + note.start;
      const end = start + note.held;
      const filter = ac.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(500, start);
      filter.frequency.linearRampToValueAtTime(kind === "victory" ? 2400 : 900, start + 0.12);
      filter.frequency.linearRampToValueAtTime(kind === "victory" ? 1300 : 500, end);
      const env = ac.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(0.085, start + 0.05);
      env.gain.setValueAtTime(0.085, Math.max(start + 0.06, end - 0.4));
      env.gain.linearRampToValueAtTime(0.0001, end + 0.3);
      filter.connect(env);
      env.connect(this.out);
      this.send(env, 0.6);
      for (const cents of [-5, 5]) {
        const osc = ac.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = hz(note.midi + shift);
        osc.detune.value = cents;
        osc.connect(filter);
        osc.start(start);
        osc.stop(end + 0.35);
      }
    }
    if (kind === "victory") {
      // The drum layer is silent outside the replay, so the timpani go straight to the bus.
      this.bassDrum(at, 0.8, this.out);
      this.bassDrum(at + 0.66, 1, this.out);
    }
  }
}

/** A long, soft hall for the score: a church rather than the tent the foley sits in. */
function hallImpulse(ac: BaseAudioContext, seconds = 3.2): AudioBuffer {
  const length = Math.floor(ac.sampleRate * seconds);
  const ir = ac.createBuffer(2, length, ac.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = ir.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      smooth = smooth * 0.72 + (Math.random() * 2 - 1) * 0.28;
      data[i] = smooth * Math.pow(1 - t, 2.6) * 0.8;
    }
  }
  return ir;
}

// --- Wind ------------------------------------------------------------------------

class Wind {
  private readonly level: GainNode;
  private readonly howl: BiquadFilterNode;
  private readonly ac: BaseAudioContext;

  constructor(ac: BaseAudioContext, destination: AudioNode) {
    this.ac = ac;
    const seconds = 7;
    const length = Math.floor(ac.sampleRate * seconds);
    const buffer = ac.createBuffer(2, length, ac.sampleRate);
    const fade = Math.floor(ac.sampleRate * 0.5);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      let last = 0;
      for (let i = 0; i < length; i += 1) {
        last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
        data[i] = last * 3;
      }
      // Fold the tail into the head so the loop has no seam.
      for (let i = 0; i < fade; i += 1) {
        const t = i / fade;
        data[i] = data[i]! * t + data[length - fade + i]! * (1 - t);
      }
    }
    const src = ac.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopEnd = (length - fade) / ac.sampleRate;

    this.howl = ac.createBiquadFilter();
    this.howl.type = "bandpass";
    this.howl.Q.value = 3.5;
    this.howl.frequency.value = 480;
    const howlGain = ac.createGain();
    howlGain.gain.value = 0.8;
    const body = ac.createBiquadFilter();
    body.type = "lowpass";
    body.frequency.value = 700;
    const bodyGain = ac.createGain();
    bodyGain.gain.value = 0.5;

    this.level = ac.createGain();
    this.level.gain.value = 0;
    src.connect(this.howl);
    this.howl.connect(howlGain);
    howlGain.connect(this.level);
    src.connect(body);
    body.connect(bodyGain);
    bodyGain.connect(this.level);
    this.level.connect(destination);
    src.start();
  }

  /** `storm` is 0 for a still day and 1 for a blizzard overhead. */
  set(storm: number, audible: boolean): void {
    const now = this.ac.currentTime;
    const target = audible ? 0.035 + 0.2 * Math.max(0, Math.min(1, storm)) : 0;
    this.level.gain.setTargetAtTime(target, now, 1.2);
  }

  /** Let the howl wander: called every couple of seconds. */
  gust(storm: number): void {
    const now = this.ac.currentTime;
    const span = 260 + storm * 420;
    this.howl.frequency.setTargetAtTime(340 + Math.random() * span, now, 1.6);
  }
}

// --- Live player -----------------------------------------------------------------

let score: Score | null = null;
let wind: Wind | null = null;
let mood: Mood = "menu";
let storm = 0;
let musicOn = readMusic();
let song: Song | null = null;
let nextBar = 0;
let barIndex = 0;
let ticks = 0;

function readMusic(): boolean {
  try {
    return localStorage.getItem(MUSIC_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Today's date and the next unplayed place in today's running order. */
function claimSong(): { day: string; n: number } {
  const now = new Date();
  const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  let n = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(SONG_KEY) ?? "null") as { day?: string; n?: number } | null;
    if (saved?.day === day && typeof saved.n === "number") n = saved.n + 1;
    localStorage.setItem(SONG_KEY, JSON.stringify({ day, n }));
  } catch {
    // No storage: still never the same song twice in one visit.
    n = Math.floor(Math.random() * 1e6);
  }
  return { day, n };
}

const VOLUME_KEY = "frost-music-volume";
let musicVolume = readVolume();

function readVolume(): number {
  try {
    const saved = Number(localStorage.getItem(VOLUME_KEY) ?? "1");
    return Number.isFinite(saved) ? Math.min(1, Math.max(0, saved)) : 1;
  } catch {
    return 1;
  }
}

/** The player's own music level, 0 to 1, on top of the mix level. */
export function getMusicVolume(): number {
  return musicVolume;
}

export function setMusicVolume(value: number): void {
  musicVolume = Math.min(1, Math.max(0, value));
  try {
    localStorage.setItem(VOLUME_KEY, String(musicVolume));
  } catch {
    /* ignore quota / private mode */
  }
  apply();
}

export function isMusicOn(): boolean {
  return musicOn;
}

export function setMusicOn(value: boolean): void {
  musicOn = value;
  try {
    localStorage.setItem(MUSIC_KEY, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
  apply();
}

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function apply(): void {
  // Asking for the bus before a gesture would create an audio context the browser blocks.
  if (!score || !wind) return;
  const bus = audioBus();
  if (!bus) return;
  const playing = musicOn && !isMuted() && !hidden();
  score.out.gain.setTargetAtTime(playing ? MUSIC_LEVEL * musicVolume * musicVolume : 0, bus.ac.currentTime, 0.1);
  wind.set(storm, !isMuted() && !hidden());
}

function tick(): void {
  if (!score || !wind) return;
  const bus = audioBus();
  if (!bus) return;
  ticks += 1;
  if (ticks % 16 === 0) wind.gust(storm);
  if (!musicOn || isMuted() || hidden()) {
    // Nothing is scheduled while silent; the song picks up where it stopped when sound returns.
    nextBar = 0;
    return;
  }
  const now = bus.ac.currentTime;
  if (nextBar < now) nextBar = now + 0.12;
  while (nextBar < now + 0.5) {
    if (!song || barIndex >= song.bars.length) {
      if (song) nextBar += SONG_GAP;
      const next = claimSong();
      song = composeSong(next.day, next.n);
      barIndex = 0;
      if (nextBar >= now + 0.5) break;
    }
    score.bar(song, barIndex, nextBar);
    barIndex += 1;
    nextBar += song.beat * song.beats;
  }
}

/** Build the instruments once audio is awake. Safe to call on every gesture. */
function start(): void {
  if (score) {
    apply();
    return;
  }
  const bus = audioBus();
  if (!bus) return;
  score = new Score(bus.ac, bus.out);
  wind = new Wind(bus.ac, effectsBus() ?? bus.out);
  score.mix(mood, bus.ac.currentTime, 0.1);
  apply();
  tick();
  window.setInterval(tick, 125);
}

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", start, { capture: true });
  window.addEventListener("keydown", start, { capture: true });
  document.addEventListener("visibilitychange", apply);
  if (import.meta.env.DEV) {
    (window as unknown as { __frostScore?: unknown }).__frostScore = { Score, composeSong };
  }
}

/** Set what the score should be doing. A win or a loss plays its figure once, on the change. */
export function setMood(next: Mood): void {
  if (next === mood) return;
  const previous = mood;
  mood = next;
  if (!score) return;
  const bus = audioBus();
  if (!bus) return;
  const now = bus.ac.currentTime;
  score.mix(next, now, next === "replay" ? 0.6 : 1.6);
  if ((next === "victory" || next === "defeat") && previous !== "victory" && previous !== "defeat") {
    // The figure is written in D; move it to the key of the song under it.
    let shift = song ? (song.tonic - 2 + 12) % 12 : 0;
    if (shift > 6) shift -= 12;
    if (musicOn && !isMuted()) score.sting(next, now + 0.1, shift);
  }
}

/** How hard the weather is blowing on the board, 0 to 1. */
export function setStorm(level: number): void {
  storm = level;
  apply();
}

/** Re-read the sound switch after it changes. */
export function refreshAudio(): void {
  apply();
}
