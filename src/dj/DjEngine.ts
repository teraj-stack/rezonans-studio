/**
 * DjEngine — the audio core of the 2-deck performance controller tab.
 *
 * Graph per deck:
 *   DeckWorklet → TRIM → EQ(HI/MID/LOW) → CFX → BEAT FX → PAD FX → [meter, HP cue]
 *     → CH FADER → CROSSFADER → MASTER BUS
 * Master: MASTER BUS (+ sampler, mic) → MASTER LEVEL → limiter → out / recorder / HP.
 */
import { createProceduralImpulse } from '../audio/exporters';
import { DECK_WORKLET_SOURCE } from './deckWorklet';
import { BEAT_FRACTIONS, BeatFxType, BEAT_FX_LIST, CfxMode, CfxUnit, FxUnit } from './fxUnits';
import { AiLoop, parseKey } from './loopModel';

export type PadMode = 'hotcue' | 'keyboard' | 'padfx1' | 'padfx2' | 'beatjump' | 'beatloop' | 'sampler' | 'keyshift';

export interface DjTrack {
  id: string;
  title: string;
  source: 'ai' | 'file' | 'demo' | 'studio';
  bpm: number;
  key: string;
  firstBeat: number;
  duration: number;
  buffer: AudioBuffer;
  peaks: Float32Array;
  bands: { low: Float32Array; high: Float32Array; amp: Float32Array; binSec: number };
  loop?: AiLoop;
}

export interface HotCue {
  pos: number;
  loopEnd?: number;
}

export const HOT_CUE_COLORS = ['#ff3b5c', '#ff8a00', '#ffd200', '#2fe06b', '#18c8ff', '#4b6bff', '#b04bff', '#ff4bd8'];

export interface DeckState {
  index: 0 | 1;
  track: DjTrack | null;
  playing: boolean;
  tempoPct: number; // fader value in %
  tempoRange: number; // 6, 10, 16, 100
  keyShift: number;
  masterTempo: boolean; // key lock
  sync: boolean;
  cuePoint: number;
  hotCues: (HotCue | null)[];
  loop: { in: number | null; out: number | null; active: boolean };
  adjust: 'none' | 'in' | 'out';
  padMode: PadMode;
  cueHeld: boolean;
  previewHotCue: number | null;
  vinyl: boolean;
  rollActive: boolean;
  activePads: Set<number>;
  keyboardRootPad: number | null;
}

export interface ChannelState {
  trim: number; // -1..1
  hi: number;
  mid: number;
  low: number;
  cfx: number;
  fader: number; // 0..1
  cue: boolean;
}

export interface SamplerSlot {
  name: string;
  buffer: AudioBuffer;
  kind: 'oneshot' | 'loop';
  bpm?: number;
  gain: number;
}

export interface MixerState {
  crossfader: number; // -1..1
  xfCurve: 'smooth' | 'sharp';
  masterLevel: number; // 0..1
  masterCue: boolean;
  hpMix: number; // -1 cue .. 1 master
  hpLevel: number;
  micLevel: number;
  micOn: boolean;
  smartCfx: boolean;
  cfxMode: CfxMode;
  smartFader: boolean;
  quantize: boolean;
  samplerVolume: number;
  recording: boolean;
  hpDeviceId: string | null;
  beatFx: {
    type: BeatFxType;
    fracIdx: number;
    channel: '1' | '2' | 'both';
    depth: number;
    on: boolean;
    tapBpm: number | null;
  };
}

interface LiveDeck {
  pos: number; // buffer samples
  rate: number;
  t: number;
  playing: boolean;
}

interface DeckNodes {
  node: AudioWorkletNode;
  trim: GainNode;
  hi: BiquadFilterNode;
  mid: BiquadFilterNode;
  low: BiquadFilterNode;
  cfx: CfxUnit;
  beatFx: FxUnit;
  padFx: FxUnit;
  meter: AnalyserNode;
  cueSend: GainNode;
  fader: GainNode;
  xf: GainNode;
}

const PAD_FX_DEFS: Record<'padfx1' | 'padfx2', { label: string; kind: BeatFxType | 'brake' | 'backspin'; frac: number; depth?: number }[]> = {
  padfx1: [
    { label: 'ROLL 1/4', kind: 'roll', frac: 1 / 4 },
    { label: 'ROLL 1/8', kind: 'roll', frac: 1 / 8 },
    { label: 'ECHO 1/2', kind: 'echo', frac: 1 / 2, depth: 0.8 },
    { label: 'ECHO 3/4', kind: 'echo', frac: 3 / 4, depth: 0.8 },
    { label: 'REVERB', kind: 'reverb', frac: 1, depth: 0.85 },
    { label: 'TRANS 1/8', kind: 'trans', frac: 1 / 8, depth: 1 },
    { label: 'FILTER', kind: 'filter', frac: 2, depth: 0.8 },
    { label: 'BRAKE', kind: 'brake', frac: 1 },
  ],
  padfx2: [
    { label: 'ROLL 1/16', kind: 'roll', frac: 1 / 16 },
    { label: 'ROLL 1/2', kind: 'roll', frac: 1 / 2 },
    { label: 'DELAY 1/4', kind: 'delay', frac: 1 / 4, depth: 0.75 },
    { label: 'PING PONG', kind: 'pingpong', frac: 1 / 2, depth: 0.75 },
    { label: 'FLANGER', kind: 'flanger', frac: 4, depth: 0.8 },
    { label: 'PHASER', kind: 'phaser', frac: 4, depth: 0.8 },
    { label: 'TRANS 1/16', kind: 'trans', frac: 1 / 16, depth: 1 },
    { label: 'BACKSPIN', kind: 'backspin', frac: 1 },
  ],
};

export function padFxLabel(mode: 'padfx1' | 'padfx2', i: number) {
  return PAD_FX_DEFS[mode][i].label;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function shiftedKeyName(key: string, semis: number): string {
  const pk = parseKey(key);
  if (!pk) return key || '—';
  const r = (((pk.root + semis) % 12) + 12) % 12;
  return `${NOTE_NAMES[r]}${pk.minor ? 'm' : ''}`;
}

const SECONDS_PER_REV = 1.8; // 33⅓ RPM

const db = (d: number) => Math.pow(10, d / 20);

export class DjEngine {
  ctx: AudioContext | null = null;
  ready = false;
  version = 0;
  private listeners = new Set<() => void>();
  decks: [DeckState, DeckState];
  channels: [ChannelState, ChannelState];
  mixer: MixerState;
  masterDeck: 0 | 1 | null = null;
  library: DjTrack[] = [];
  browseIndex = 0;
  sampler: (SamplerSlot | null)[] = new Array(16).fill(null);
  samplerPlaying = new Set<number>();
  private samplerSources = new Map<number, AudioBufferSourceNode>();
  private cueStore = new Map<string, (HotCue | null)[]>();

  private live: [LiveDeck, LiveDeck] = [
    { pos: 0, rate: 0, t: 0, playing: false },
    { pos: 0, rate: 0, t: 0, playing: false },
  ];
  private nodes: DeckNodes[] = [];
  private masterBus!: GainNode;
  private masterGain!: GainNode;
  private limiter!: DynamicsCompressorNode;
  private masterMeterL!: AnalyserNode;
  private masterMeterR!: AnalyserNode;
  private samplerBus!: GainNode;
  private micGain!: GainNode;
  private micStream: MediaStream | null = null;
  private cueBus!: GainNode;
  private hpCueGain!: GainNode;
  private hpMasterGain!: GainNode;
  private hpOut!: GainNode;
  private hpDest!: MediaStreamAudioDestinationNode;
  private hpAudio: HTMLAudioElement | null = null;
  private recDest!: MediaStreamAudioDestinationNode;
  private recorder: MediaRecorder | null = null;
  private recChunks: Blob[] = [];
  private previewSrc: AudioBufferSourceNode | null = null;
  private bendTimers: number[] = [0, 0];
  private tapTimes: number[] = [];
  private meterBuf = new Float32Array(1024);

  constructor() {
    const mkDeck = (i: 0 | 1): DeckState => ({
      index: i,
      track: null,
      playing: false,
      tempoPct: 0,
      tempoRange: 10,
      keyShift: 0,
      masterTempo: false,
      sync: false,
      cuePoint: 0,
      hotCues: new Array(8).fill(null),
      loop: { in: null, out: null, active: false },
      adjust: 'none',
      padMode: 'hotcue',
      cueHeld: false,
      previewHotCue: null,
      vinyl: true,
      rollActive: false,
      activePads: new Set(),
      keyboardRootPad: null,
    });
    this.decks = [mkDeck(0), mkDeck(1)];
    const mkCh = (): ChannelState => ({ trim: 0, hi: 0, mid: 0, low: 0, cfx: 0, fader: 0.8, cue: false });
    this.channels = [mkCh(), mkCh()];
    this.mixer = {
      crossfader: 0,
      xfCurve: 'smooth',
      masterLevel: 0.75,
      masterCue: false,
      hpMix: 0,
      hpLevel: 0.6,
      micLevel: 0.5,
      micOn: false,
      smartCfx: false,
      cfxMode: 'filter',
      smartFader: false,
      quantize: true,
      samplerVolume: 0.8,
      recording: false,
      hpDeviceId: null,
      beatFx: { type: 'echo', fracIdx: 5, channel: 'both', depth: 0.5, on: false, tapBpm: null },
    };
  }

  // ------------------------------------------------------------------ infra
  subscribe(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  bump() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  async init(): Promise<void> {
    if (this.ready) {
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const url = URL.createObjectURL(new Blob([DECK_WORKLET_SOURCE], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const impulse = createProceduralImpulse(ctx, 2.4, 4800);

    this.masterBus = ctx.createGain();
    this.masterGain = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value = 2;
    this.limiter.ratio.value = 18;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.1;
    this.masterBus.connect(this.masterGain);
    this.masterGain.connect(this.limiter);
    this.limiter.connect(ctx.destination);
    const split = ctx.createChannelSplitter(2);
    this.masterMeterL = ctx.createAnalyser();
    this.masterMeterR = ctx.createAnalyser();
    this.masterMeterL.fftSize = this.masterMeterR.fftSize = 1024;
    this.limiter.connect(split);
    split.connect(this.masterMeterL, 0);
    split.connect(this.masterMeterR, 1);
    this.recDest = ctx.createMediaStreamDestination();
    this.limiter.connect(this.recDest);

    this.samplerBus = ctx.createGain();
    this.samplerBus.connect(this.masterBus);
    this.micGain = ctx.createGain();
    this.micGain.gain.value = 0;
    this.micGain.connect(this.masterBus);

    // headphones
    this.cueBus = ctx.createGain();
    this.hpCueGain = ctx.createGain();
    this.hpMasterGain = ctx.createGain();
    this.hpOut = ctx.createGain();
    this.hpDest = ctx.createMediaStreamDestination();
    this.cueBus.connect(this.hpCueGain);
    this.limiter.connect(this.hpMasterGain);
    this.hpCueGain.connect(this.hpOut);
    this.hpMasterGain.connect(this.hpOut);
    this.hpOut.connect(this.hpDest);

    for (let i = 0; i < 2; i++) {
      const node = new AudioWorkletNode(ctx, 'dj-deck', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      const trim = ctx.createGain();
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 220;
      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1000;
      mid.Q.value = 0.75;
      const hi = ctx.createBiquadFilter();
      hi.type = 'highshelf';
      hi.frequency.value = 2800;
      const cfx = new CfxUnit(ctx, noise, impulse);
      const beatFx = new FxUnit(ctx);
      const padFx = new FxUnit(ctx);
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      const cueSend = ctx.createGain();
      cueSend.gain.value = 0;
      const fader = ctx.createGain();
      const xf = ctx.createGain();
      node.connect(trim);
      trim.connect(low);
      low.connect(mid);
      mid.connect(hi);
      hi.connect(cfx.input);
      cfx.output.connect(beatFx.input);
      beatFx.output.connect(padFx.input);
      padFx.output.connect(meter);
      padFx.output.connect(cueSend);
      cueSend.connect(this.cueBus);
      padFx.output.connect(fader);
      fader.connect(xf);
      xf.connect(this.masterBus);
      const idx = i as 0 | 1;
      node.port.onmessage = (e) => this.onDeckMsg(idx, e.data);
      this.nodes.push({ node, trim, hi, mid, low, cfx, beatFx, padFx, meter, cueSend, fader, xf });
    }
    this.ready = true;
    this.applyAllMixer();
    this.bump();
  }

  private onDeckMsg(i: 0 | 1, m: { type: string; pos?: number; rate?: number; playing?: boolean; t?: number }) {
    if (m.type === 'pos') {
      const l = this.live[i];
      l.pos = m.pos!;
      l.rate = m.rate!;
      l.t = m.t!;
      const was = l.playing;
      l.playing = !!m.playing;
      if (was !== l.playing && this.decks[i].playing !== l.playing && !this.decks[i].cueHeld) {
        this.decks[i].playing = l.playing;
        this.bump();
      }
    } else if (m.type === 'ended') {
      this.decks[i].playing = false;
      this.bump();
    }
  }

  private post(i: number, msg: Record<string, unknown>, transfer?: Transferable[]) {
    this.nodes[i]?.node.port.postMessage(msg, transfer ?? []);
  }

  // --------------------------------------------------------------- timing
  /** Current deck position in seconds (interpolated). */
  getPosition(i: 0 | 1): number {
    const d = this.decks[i];
    if (!d.track || !this.ctx) return 0;
    const sr = d.track.buffer.sampleRate;
    const l = this.live[i];
    const dt = Math.max(0, Math.min(0.1, this.ctx.currentTime - l.t));
    const ctxSr = this.ctx.sampleRate;
    const pos = l.pos + l.rate * dt * ctxSr * (sr / ctxSr);
    return Math.max(0, Math.min(d.track.duration, pos / sr));
  }

  getLiveRate(i: 0 | 1) {
    return this.live[i].rate;
  }

  tempoRate(i: 0 | 1): number {
    return 1 + this.decks[i].tempoPct / 100;
  }

  effectiveBpm(i: 0 | 1): number {
    const t = this.decks[i].track;
    return t ? t.bpm * this.tempoRate(i) : 0;
  }

  beatLen(i: 0 | 1): number {
    const t = this.decks[i].track;
    return t ? 60 / t.bpm : 0.5;
  }

  getMasterIndex(): 0 | 1 | null {
    if (this.masterDeck !== null && this.decks[this.masterDeck].track) return this.masterDeck;
    const playing = this.decks.find((d) => d.track && d.playing);
    if (playing) return playing.index;
    const loaded = this.decks.find((d) => d.track);
    return loaded ? loaded.index : null;
  }

  masterBpm(): number {
    if (this.mixer.beatFx.tapBpm) return this.mixer.beatFx.tapBpm;
    const m = this.getMasterIndex();
    return m === null ? 120 : this.effectiveBpm(m);
  }

  private snapToBeat(i: 0 | 1, sec: number, force = false): number {
    const t = this.decks[i].track;
    if (!t || (!this.mixer.quantize && !force)) return sec;
    const bl = 60 / t.bpm;
    const k = Math.round((sec - t.firstBeat) / bl);
    return Math.max(0, t.firstBeat + k * bl);
  }

  private beatPhase(i: 0 | 1): number {
    const t = this.decks[i].track!;
    const bl = 60 / t.bpm;
    const p = (this.getPosition(i) - t.firstBeat) / bl;
    return p - Math.floor(p);
  }

  // ---------------------------------------------------------------- library
  addTrack(t: DjTrack) {
    this.library.push(t);
    this.browseIndex = this.library.length - 1;
    this.bump();
  }

  removeTrack(id: string) {
    this.library = this.library.filter((t) => t.id !== id);
    this.browseIndex = Math.min(this.browseIndex, Math.max(0, this.library.length - 1));
    this.bump();
  }

  browse(delta: number) {
    if (!this.library.length) return;
    this.browseIndex = (this.browseIndex + delta + this.library.length) % this.library.length;
    this.bump();
  }

  loadSelected(i: 0 | 1) {
    const t = this.library[this.browseIndex];
    if (t) this.loadTrack(i, t);
  }

  loadTrack(i: 0 | 1, t: DjTrack) {
    if (!this.ready) return;
    const d = this.decks[i];
    if (d.track) this.cueStore.set(d.track.id, d.hotCues);
    d.track = t;
    d.playing = false;
    d.cueHeld = false;
    d.loop = { in: null, out: null, active: false };
    d.adjust = 'none';
    d.keyShift = 0;
    d.hotCues = this.cueStore.get(t.id) ?? new Array(8).fill(null);
    d.cuePoint = t.firstBeat;
    const L = t.buffer.getChannelData(0).slice();
    const R = (t.buffer.numberOfChannels > 1 ? t.buffer.getChannelData(1) : t.buffer.getChannelData(0)).slice();
    this.post(i, { type: 'load', L, R, sr: t.buffer.sampleRate }, [L.buffer, R.buffer]);
    this.post(i, { type: 'key', semi: 0 });
    this.post(i, { type: 'loop', on: false, inS: 0, outS: 0 });
    this.seek(i, d.cuePoint);
    this.live[i] = { pos: d.cuePoint * t.buffer.sampleRate, rate: 0, t: this.ctx!.currentTime, playing: false };
    if (d.sync) this.applySync(i, true);
    this.applyRate(i);
    this.bump();
  }

  // --------------------------------------------------------------- transport
  seek(i: 0 | 1, sec: number) {
    const t = this.decks[i].track;
    if (!t) return;
    const s = Math.max(0, Math.min(t.duration - 0.01, sec)) * t.buffer.sampleRate;
    this.post(i, { type: 'seek', pos: s });
    this.live[i].pos = s;
    this.live[i].t = this.ctx?.currentTime ?? 0;
  }

  play(i: 0 | 1) {
    const d = this.decks[i];
    if (!d.track) return;
    d.playing = true;
    this.post(i, { type: 'play' });
    this.live[i].playing = true;
    this.bump();
  }

  pause(i: 0 | 1) {
    const d = this.decks[i];
    d.playing = false;
    this.post(i, { type: 'pause' });
    this.live[i].playing = false;
    this.bump();
  }

  playPause(i: 0 | 1, shift = false) {
    const d = this.decks[i];
    if (!d.track) return;
    if (shift) {
      // SHIFT + PLAY: stutter — return to cue and keep playing
      this.seek(i, d.cuePoint);
      this.play(i);
      return;
    }
    if (d.cueHeld) {
      // PLAY while holding CUE → keep playing after release
      d.cueHeld = false;
      this.bump();
      return;
    }
    if (d.playing) {
      if (d.vinyl && this.vinylBrakeOnStop) this.post(i, { type: 'brake', dur: 0.35 });
      else this.pause(i);
      d.playing = false;
      this.bump();
    } else this.play(i);
  }

  vinylBrakeOnStop = false;

  cueDown(i: 0 | 1, shift = false) {
    const d = this.decks[i];
    if (!d.track) return;
    if (shift) {
      this.pause(i);
      this.seek(i, 0);
      return;
    }
    if (d.playing) {
      this.pause(i);
      this.seek(i, d.cuePoint);
      return;
    }
    const pos = this.getPosition(i);
    if (Math.abs(pos - d.cuePoint) > 0.02) {
      d.cuePoint = this.snapToBeat(i, pos);
      this.seek(i, d.cuePoint);
    }
    d.cueHeld = true;
    this.play(i);
  }

  cueUp(i: 0 | 1) {
    const d = this.decks[i];
    if (!d.cueHeld) return;
    d.cueHeld = false;
    this.pause(i);
    this.seek(i, d.cuePoint);
    this.bump();
  }

  // --------------------------------------------------------------- tempo
  applyRate(i: 0 | 1) {
    const d = this.decks[i];
    this.post(i, { type: 'rate', rate: this.tempoRate(i) });
    this.post(i, { type: 'masterTempo', on: d.masterTempo });
    this.updateFxTiming();
  }

  setTempo(i: 0 | 1, pct: number, fromUser = true) {
    const d = this.decks[i];
    if (fromUser && d.sync && this.getMasterIndex() !== i) d.sync = false;
    d.tempoPct = pct;
    this.applyRate(i);
    // followers track master
    const other = (1 - i) as 0 | 1;
    if (this.getMasterIndex() === i && this.decks[other].sync) this.applySync(other, false);
    this.bump();
  }

  cycleTempoRange(i: 0 | 1) {
    const ranges = [6, 10, 16, 100];
    const d = this.decks[i];
    d.tempoRange = ranges[(ranges.indexOf(d.tempoRange) + 1) % ranges.length];
    d.tempoPct = Math.max(-d.tempoRange, Math.min(d.tempoRange, d.tempoPct));
    this.applyRate(i);
    this.bump();
  }

  toggleSync(i: 0 | 1) {
    const d = this.decks[i];
    if (!d.track) return;
    d.sync = !d.sync;
    if (d.sync) {
      const m = this.getMasterIndex();
      if (m === null || m === i) {
        // nothing to follow: become master
        this.masterDeck = i;
      } else this.applySync(i, true);
    }
    this.bump();
  }

  setMaster(i: 0 | 1) {
    this.masterDeck = i;
    this.bump();
  }

  private applySync(i: 0 | 1, phase: boolean) {
    const m = this.getMasterIndex();
    const d = this.decks[i];
    if (m === null || m === i || !d.track) return;
    const target = this.effectiveBpm(m);
    if (!target) return;
    d.tempoPct = (target / d.track.bpm - 1) * 100;
    this.post(i, { type: 'rate', rate: this.tempoRate(i) });
    if (phase && this.decks[m].playing) {
      const diff = this.beatPhase(m) - this.beatPhase(i);
      let adj = diff;
      if (adj > 0.5) adj -= 1;
      if (adj < -0.5) adj += 1;
      this.seek(i, this.getPosition(i) + adj * this.beatLen(i));
    }
    this.updateFxTiming();
  }

  setKeyShift(i: 0 | 1, semis: number) {
    const d = this.decks[i];
    d.keyShift = Math.max(-12, Math.min(12, semis));
    this.post(i, { type: 'key', semi: d.keyShift });
    this.bump();
  }

  keySync(i: 0 | 1) {
    const other = this.decks[1 - i];
    const d = this.decks[i];
    if (!d.track || !other.track) return;
    const a = parseKey(d.track.key);
    const b = parseKey(other.track.key);
    if (!a || !b) {
      this.setKeyShift(i, other.keyShift);
      return;
    }
    // match relative major/minor roots
    const ra = a.minor ? (a.root + 3) % 12 : a.root;
    const rb = b.minor ? (b.root + 3) % 12 : b.root;
    let diff = ((rb + other.keyShift - ra) % 12 + 12) % 12;
    if (diff > 6) diff -= 12;
    this.setKeyShift(i, diff);
  }

  toggleMasterTempo(i: 0 | 1) {
    const d = this.decks[i];
    d.masterTempo = !d.masterTempo;
    this.applyRate(i);
    this.bump();
  }

  // --------------------------------------------------------------- jog
  jogTouch(i: 0 | 1, on: boolean, region: 'top' | 'rim') {
    const d = this.decks[i];
    if (!d.track) return;
    if (region === 'top' && d.vinyl && d.adjust === 'none') {
      this.post(i, { type: on ? 'scratchStart' : 'scratchEnd' });
    }
  }

  /** delta in revolutions; dt in seconds */
  jogMove(i: 0 | 1, deltaRev: number, dt: number, region: 'top' | 'rim', shift: boolean) {
    const d = this.decks[i];
    const t = d.track;
    if (!t) return;
    const sr = t.buffer.sampleRate;
    if (d.adjust !== 'none' && d.loop.in !== null && d.loop.out !== null) {
      const delta = deltaRev * 0.5;
      if (d.adjust === 'in') d.loop.in = Math.max(0, Math.min(d.loop.out - 0.03, d.loop.in + delta));
      else d.loop.out = Math.max(d.loop.in + 0.03, Math.min(t.duration, d.loop.out + delta));
      this.applyLoop(i);
      this.bump();
      return;
    }
    if (shift) {
      this.post(i, { type: 'searchDelta', d: deltaRev * SECONDS_PER_REV * 10 * sr });
      return;
    }
    if (region === 'top' && d.vinyl) {
      this.post(i, { type: 'scratchDelta', d: deltaRev * SECONDS_PER_REV * sr });
      return;
    }
    // pitch bend (nudge)
    const vel = deltaRev / Math.max(0.004, dt); // rev/s
    const bend = Math.max(-0.5, Math.min(0.5, vel * 0.12));
    if (d.playing) this.post(i, { type: 'bend', bend });
    else this.post(i, { type: 'searchDelta', d: deltaRev * SECONDS_PER_REV * sr * 0.5 });
    window.clearTimeout(this.bendTimers[i]);
    this.bendTimers[i] = window.setTimeout(() => this.post(i, { type: 'bend', bend: 0 }), 60);
  }

  toggleVinyl(i: 0 | 1) {
    this.decks[i].vinyl = !this.decks[i].vinyl;
    this.bump();
  }

  // --------------------------------------------------------------- loops
  private applyLoop(i: 0 | 1) {
    const d = this.decks[i];
    const t = d.track;
    if (!t) return;
    const sr = t.buffer.sampleRate;
    const on = d.loop.active && d.loop.in !== null && d.loop.out !== null;
    this.post(i, { type: 'loop', on, inS: (d.loop.in ?? 0) * sr, outS: (d.loop.out ?? 0) * sr });
  }

  loopIn(i: 0 | 1, shift = false) {
    const d = this.decks[i];
    if (!d.track) return;
    if (shift) {
      if (d.loop.active) d.adjust = d.adjust === 'in' ? 'none' : 'in';
      this.bump();
      return;
    }
    d.adjust = 'none';
    const p = this.snapToBeat(i, this.getPosition(i));
    d.loop = { in: p, out: null, active: false };
    if (!d.playing) d.cuePoint = p;
    this.applyLoop(i);
    this.bump();
  }

  loopOut(i: 0 | 1, shift = false) {
    const d = this.decks[i];
    if (!d.track) return;
    if (shift) {
      if (d.loop.active) d.adjust = d.adjust === 'out' ? 'none' : 'out';
      this.bump();
      return;
    }
    d.adjust = 'none';
    if (d.loop.in === null) return;
    if (d.loop.active) {
      // OUT while looping re-sets the end point
      const p = this.snapToBeat(i, this.getPosition(i));
      if (p > d.loop.in + 0.03) d.loop.out = p;
    } else {
      const p = this.snapToBeat(i, this.getPosition(i));
      if (p <= d.loop.in + 0.03) return;
      d.loop.out = p;
      d.loop.active = true;
    }
    this.applyLoop(i);
    this.bump();
  }

  loopExitOr4Beat(i: 0 | 1, shift = false) {
    const d = this.decks[i];
    if (!d.track) return;
    if (shift) {
      // ACTIVE / RELOOP
      if (d.loop.in !== null && d.loop.out !== null) {
        d.loop.active = !d.loop.active;
        if (d.loop.active) this.seek(i, d.loop.in);
        this.applyLoop(i);
        this.bump();
      }
      return;
    }
    if (d.loop.active) {
      d.loop.active = false;
      d.adjust = 'none';
      this.applyLoop(i);
      this.bump();
      return;
    }
    this.beatLoop(i, 4);
  }

  beatLoop(i: 0 | 1, beats: number) {
    const d = this.decks[i];
    if (!d.track) return;
    const bl = this.beatLen(i);
    const len = beats * bl;
    if (d.loop.active && d.loop.in !== null && d.loop.out !== null && Math.abs(d.loop.out - d.loop.in - len) < 0.002) {
      d.loop.active = false;
      this.applyLoop(i);
      this.bump();
      return;
    }
    const pos = this.getPosition(i);
    const t = d.track;
    let start: number;
    if (this.mixer.quantize) {
      const k = Math.floor((pos - t.firstBeat) / (beats < 1 ? len : bl) + 1e-6);
      start = t.firstBeat + k * (beats < 1 ? len : bl);
    } else start = pos;
    d.loop = { in: Math.max(0, start), out: Math.max(0, start) + len, active: true };
    d.adjust = 'none';
    this.applyLoop(i);
    this.bump();
  }

  loopCall(i: 0 | 1, dir: -1 | 1, shift = false) {
    const d = this.decks[i];
    if (!d.track) return;
    if (shift) {
      if (dir < 0) {
        // DEL — delete the stored loop
        d.loop = { in: null, out: null, active: false };
        this.applyLoop(i);
      } else {
        // MEMORY — store loop (or position) to first free hot cue
        const free = d.hotCues.findIndex((h) => !h);
        if (free >= 0) {
          d.hotCues[free] =
            d.loop.in !== null && d.loop.out !== null ? { pos: d.loop.in, loopEnd: d.loop.out } : { pos: this.snapToBeat(i, this.getPosition(i)) };
        }
      }
      this.bump();
      return;
    }
    if (d.loop.active && d.loop.in !== null && d.loop.out !== null) {
      const len = d.loop.out - d.loop.in;
      const nl = dir < 0 ? len / 2 : len * 2;
      if (nl < 0.02 || d.loop.in + nl > d.track.duration) return;
      d.loop.out = d.loop.in + nl;
      this.applyLoop(i);
      this.bump();
      return;
    }
    // CUE CALL: jump to previous/next hot cue
    const pos = this.getPosition(i);
    const cues = d.hotCues.filter((h): h is HotCue => !!h).map((h) => h.pos).sort((a, b) => a - b);
    const target = dir < 0 ? [...cues].reverse().find((c) => c < pos - 0.05) : cues.find((c) => c > pos + 0.05);
    if (target !== undefined) {
      d.cuePoint = target;
      this.seek(i, target);
      this.bump();
    }
  }

  beatJump(i: 0 | 1, beats: number) {
    const d = this.decks[i];
    if (!d.track) return;
    const delta = beats * this.beatLen(i);
    if (d.loop.active && d.loop.in !== null && d.loop.out !== null) {
      d.loop.in += delta;
      d.loop.out += delta;
      this.applyLoop(i);
    }
    this.seek(i, this.getPosition(i) + delta);
    this.bump();
  }

  // --------------------------------------------------------------- hot cues / pads
  hotCue(i: 0 | 1, n: number, down: boolean, shift: boolean) {
    const d = this.decks[i];
    if (!d.track) return;
    if (!down) {
      if (d.previewHotCue === n) {
        d.previewHotCue = null;
        this.pause(i);
        const h = d.hotCues[n];
        if (h) this.seek(i, h.pos);
      }
      this.bump();
      return;
    }
    if (shift) {
      d.hotCues[n] = null;
      this.bump();
      return;
    }
    const h = d.hotCues[n];
    if (!h) {
      d.hotCues[n] =
        d.loop.active && d.loop.in !== null && d.loop.out !== null
          ? { pos: d.loop.in, loopEnd: d.loop.out }
          : { pos: this.snapToBeat(i, this.getPosition(i)) };
      this.bump();
      return;
    }
    let target = h.pos;
    if (this.mixer.quantize && d.playing) {
      // keep beat phase when jumping (quantized hot cue)
      let ph = this.beatPhase(i);
      if (ph > 0.5) ph -= 1;
      target = Math.max(0, h.pos + ph * this.beatLen(i));
    }
    if (h.loopEnd !== undefined) {
      d.loop = { in: h.pos, out: h.loopEnd, active: true };
      this.applyLoop(i);
      target = h.pos;
    }
    this.seek(i, target);
    if (!d.playing) {
      d.previewHotCue = n;
      this.play(i);
    }
    this.bump();
  }

  keyboardPad(i: 0 | 1, n: number, down: boolean) {
    const d = this.decks[i];
    if (!d.track) return;
    const base = d.hotCues.find((h) => h)?.pos ?? d.cuePoint;
    const semis = [0, 2, 4, 5, 7, 9, 11, 12][n];
    if (down) {
      d.keyboardRootPad = n;
      this.setKeyShift(i, semis);
      this.seek(i, base);
      if (!d.playing) this.play(i);
    } else if (d.keyboardRootPad === n) {
      d.keyboardRootPad = null;
      this.pause(i);
      this.seek(i, base);
      this.bump();
    }
  }

  padFx(i: 0 | 1, mode: 'padfx1' | 'padfx2', n: number, down: boolean) {
    const d = this.decks[i];
    if (!d.track) return;
    const def = PAD_FX_DEFS[mode][n];
    const unit = this.nodes[i].padFx;
    const t = d.track;
    const sr = t.buffer.sampleRate;
    if (def.kind === 'roll') {
      if (down) {
        const len = def.frac * this.beatLen(i);
        const inSec = this.snapToBeat(i, this.getPosition(i), true);
        const pos = this.getPosition(i);
        const start = inSec <= pos ? inSec : Math.max(0, inSec - len);
        this.post(i, { type: 'roll', on: true, inS: start * sr, lenS: len * sr });
        d.rollActive = true;
      } else {
        this.post(i, { type: 'roll', on: false });
        d.rollActive = false;
      }
    } else if (def.kind === 'brake') {
      if (down) this.post(i, { type: 'brake', dur: (60 / this.effectiveBpm(i)) * 2 });
      else d.playing = this.live[i].playing;
    } else if (def.kind === 'backspin') {
      if (down) {
        this.post(i, { type: 'backspin', speed: 4, dur: 1.4 });
        d.playing = false;
      }
    } else {
      if (down) {
        unit.setType(def.kind);
        unit.update({ on: true, depth: def.depth ?? 0.8, frac: def.frac, beatSec: 60 / this.masterBpm() });
      } else unit.update({ on: false });
    }
    if (down) d.activePads.add(n);
    else d.activePads.delete(n);
    this.bump();
  }

  setPadMode(i: 0 | 1, m: PadMode) {
    this.decks[i].padMode = m;
    this.bump();
  }

  // --------------------------------------------------------------- sampler
  setSamplerSlot(idx: number, slot: SamplerSlot | null) {
    this.stopSampler(idx);
    this.sampler[idx] = slot;
    this.bump();
  }

  triggerSampler(idx: number, shift = false) {
    if (!this.ready || !this.ctx) return;
    const slot = this.sampler[idx];
    if (shift || (slot?.kind === 'loop' && this.samplerPlaying.has(idx))) {
      this.stopSampler(idx);
      return;
    }
    if (!slot) return;
    const ctx = this.ctx;
    this.stopSampler(idx);
    const src = ctx.createBufferSource();
    src.buffer = slot.buffer;
    const g = ctx.createGain();
    g.gain.value = slot.gain;
    src.connect(g);
    g.connect(this.samplerBus);
    let when = ctx.currentTime;
    if (slot.kind === 'loop') {
      src.loop = true;
      const m = this.getMasterIndex();
      if (slot.bpm && m !== null && this.decks[m].track) src.playbackRate.value = this.masterBpm() / slot.bpm;
      if (m !== null && this.decks[m].playing) {
        // quantize to next master beat
        const phase = this.beatPhase(m);
        const beatRealSec = 60 / this.effectiveBpm(m);
        when += (1 - phase) * beatRealSec;
        if ((1 - phase) > 0.97) when = ctx.currentTime;
      }
    }
    src.start(when);
    src.onended = () => {
      if (this.samplerSources.get(idx) === src) {
        this.samplerSources.delete(idx);
        this.samplerPlaying.delete(idx);
        this.bump();
      }
    };
    this.samplerSources.set(idx, src);
    this.samplerPlaying.add(idx);
    this.bump();
  }

  stopSampler(idx: number) {
    const s = this.samplerSources.get(idx);
    if (s) {
      try { s.stop(); } catch { /* noop */ }
      this.samplerSources.delete(idx);
    }
    if (this.samplerPlaying.delete(idx)) this.bump();
  }

  /** Audition a buffer through the sampler bus (Loop Lab preview). */
  preview(buffer: AudioBuffer | null, loop = true) {
    if (!this.ctx) return;
    if (this.previewSrc) {
      try { this.previewSrc.stop(); } catch { /* noop */ }
      this.previewSrc = null;
    }
    if (!buffer) return;
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = loop;
    s.connect(this.samplerBus);
    s.start();
    this.previewSrc = s;
  }

  // --------------------------------------------------------------- mixer
  setChannel(i: 0 | 1, patch: Partial<ChannelState>) {
    Object.assign(this.channels[i], patch);
    this.applyChannel(i);
    this.bump();
  }

  setMixer(patch: Partial<MixerState>) {
    Object.assign(this.mixer, patch);
    if (patch.smartFader) {
      // SMART FADER: auto-sync both decks to the master
      const m = this.getMasterIndex();
      if (m !== null) {
        const o = (1 - m) as 0 | 1;
        if (this.decks[o].track) {
          this.decks[o].sync = true;
          this.applySync(o, true);
        }
      }
    }
    this.applyAllMixer();
    this.bump();
  }

  private applyChannel(i: 0 | 1) {
    if (!this.ready || !this.ctx) return;
    const c = this.channels[i];
    const n = this.nodes[i];
    const t = this.ctx.currentTime;
    const tc = 0.012;
    const trimDb = c.trim >= 0 ? 9 * c.trim : 40 * c.trim;
    n.trim.gain.setTargetAtTime(c.trim <= -0.99 ? 0 : db(trimDb), t, tc);
    const eq = (v: number) => (v >= 0 ? 6 * v : 26 * v);
    // SMART FADER bass swap
    let lowExtra = 0;
    if (this.mixer.smartFader) {
      const x = this.mixer.crossfader;
      const away = i === 0 ? Math.max(0, x) : Math.max(0, -x);
      lowExtra = -26 * Math.min(1, away * 2);
    }
    n.low.gain.setTargetAtTime(Math.max(-40, eq(c.low) + lowExtra), t, tc);
    n.mid.gain.setTargetAtTime(eq(c.mid), t, tc);
    n.hi.gain.setTargetAtTime(eq(c.hi), t, tc);
    n.cfx.set(c.cfx, this.mixer.cfxMode, this.mixer.smartCfx, 60 / Math.max(40, this.masterBpm()));
    n.fader.gain.setTargetAtTime(Math.pow(c.fader, 1.5), t, tc);
    n.cueSend.gain.setTargetAtTime(c.cue ? 1 : 0, t, tc);
  }

  private crossfaderGain(i: 0 | 1): number {
    const x = this.mixer.crossfader; // -1 = A, 1 = B
    const p = (x + 1) / 2; // 0..1
    const v = i === 0 ? 1 - p : p;
    if (this.mixer.xfCurve === 'sharp') return v > 0.03 ? 1 : v / 0.03;
    return Math.sin((Math.min(1, v * 2) * Math.PI) / 2) * (v >= 0.5 ? 1 : 1);
  }

  private applyAllMixer() {
    if (!this.ready || !this.ctx) return;
    const t = this.ctx.currentTime;
    const m = this.mixer;
    for (const i of [0, 1] as const) {
      this.applyChannel(i);
      this.nodes[i].xf.gain.setTargetAtTime(this.crossfaderGain(i), t, 0.004);
    }
    this.masterGain.gain.setTargetAtTime(Math.min(1.8, Math.pow(m.masterLevel / 0.75, 2)), t, 0.015);
    this.samplerBus.gain.setTargetAtTime(m.samplerVolume, t, 0.015);
    this.micGain.gain.setTargetAtTime(m.micOn ? m.micLevel * 1.6 : 0, t, 0.02);
    const hpP = (m.hpMix + 1) / 2;
    this.hpCueGain.gain.setTargetAtTime(Math.cos((hpP * Math.PI) / 2), t, 0.02);
    this.hpMasterGain.gain.setTargetAtTime(m.masterCue ? 1 : Math.sin((hpP * Math.PI) / 2), t, 0.02);
    this.hpOut.gain.setTargetAtTime(m.hpLevel * 1.4, t, 0.02);
    this.updateFxTiming();
  }

  // --------------------------------------------------------------- beat fx
  private beatFxDecks(): (0 | 1)[] {
    const c = this.mixer.beatFx.channel;
    return c === '1' ? [0] : c === '2' ? [1] : [0, 1];
  }

  updateFxTiming() {
    if (!this.ready) return;
    const bf = this.mixer.beatFx;
    const frac = BEAT_FRACTIONS[bf.fracIdx];
    const beatSec = 60 / Math.max(40, this.masterBpm());
    const targets = this.beatFxDecks();
    for (const i of [0, 1] as const) {
      const u = this.nodes[i].beatFx;
      u.setType(bf.type);
      u.update({ on: bf.on && targets.includes(i), depth: bf.depth, frac, beatSec });
      this.nodes[i].padFx.update({ beatSec });
    }
  }

  setBeatFx(patch: Partial<MixerState['beatFx']>) {
    const bf = this.mixer.beatFx;
    const wasRoll = bf.type === 'roll' && bf.on;
    const prevTargets = this.beatFxDecks();
    Object.assign(bf, patch);
    // ROLL is executed by the deck worklets
    const isRoll = bf.type === 'roll' && bf.on;
    if (wasRoll) prevTargets.forEach((i) => this.post(i, { type: 'roll', on: false }));
    if (isRoll) {
      for (const i of this.beatFxDecks()) {
        const d = this.decks[i];
        if (!d.track) continue;
        const sr = d.track.buffer.sampleRate;
        const len = BEAT_FRACTIONS[bf.fracIdx] * this.beatLen(i);
        const start = this.snapToBeat(i, this.getPosition(i), true);
        const s = start <= this.getPosition(i) ? start : Math.max(0, start - len);
        this.post(i, { type: 'roll', on: true, inS: s * sr, lenS: len * sr });
      }
    }
    this.updateFxTiming();
    this.bump();
  }

  nextBeatFx(dir: 1 | -1 = 1) {
    const idx = BEAT_FX_LIST.findIndex((f) => f.id === this.mixer.beatFx.type);
    const n = BEAT_FX_LIST[(idx + dir + BEAT_FX_LIST.length) % BEAT_FX_LIST.length].id;
    this.setBeatFx({ type: n });
  }

  beatFxStep(dir: -1 | 1) {
    const bf = this.mixer.beatFx;
    this.setBeatFx({ fracIdx: Math.max(0, Math.min(BEAT_FRACTIONS.length - 1, bf.fracIdx + dir)) });
  }

  tap() {
    const now = performance.now();
    this.tapTimes = this.tapTimes.filter((t) => now - t < 2500);
    this.tapTimes.push(now);
    if (this.tapTimes.length >= 3) {
      const iv = [];
      for (let k = 1; k < this.tapTimes.length; k++) iv.push(this.tapTimes[k] - this.tapTimes[k - 1]);
      const avg = iv.reduce((a, b) => a + b, 0) / iv.length;
      this.setBeatFx({ tapBpm: Math.round((60000 / avg) * 10) / 10 });
    }
  }

  releaseFx() {
    const beatSec = 60 / Math.max(40, this.masterBpm());
    for (const i of this.beatFxDecks()) this.nodes[i].beatFx.release(beatSec);
    this.mixer.beatFx.on = false;
    this.bump();
  }

  // --------------------------------------------------------------- mic / hp / rec
  async toggleMic(): Promise<string | null> {
    if (!this.ctx) return 'Silnik audio nie jest uruchomiony.';
    if (this.mixer.micOn) {
      this.micStream?.getTracks().forEach((t) => t.stop());
      this.micStream = null;
      this.setMixer({ micOn: false });
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      this.micStream = stream;
      const src = this.ctx.createMediaStreamSource(stream);
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 90;
      src.connect(hp);
      hp.connect(this.micGain);
      this.setMixer({ micOn: true });
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'Brak dostępu do mikrofonu.';
    }
  }

  async listOutputDevices(): Promise<MediaDeviceInfo[]> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'audiooutput');
    } catch {
      return [];
    }
  }

  /** Route the headphone (CUE) bus to a separate audio output device. */
  async setHeadphoneDevice(deviceId: string | null): Promise<string | null> {
    if (!this.ctx) return 'Silnik audio nie jest uruchomiony.';
    if (!deviceId) {
      if (this.hpAudio) {
        this.hpAudio.pause();
        this.hpAudio.srcObject = null;
        this.hpAudio = null;
      }
      this.setMixer({ hpDeviceId: null });
      return null;
    }
    const audio = this.hpAudio ?? new Audio();
    audio.srcObject = this.hpDest.stream;
    const withSink = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (!withSink.setSinkId) return 'Ta przeglądarka nie obsługuje wyboru wyjścia audio (setSinkId). Użyj Chrome / Edge.';
    try {
      await withSink.setSinkId(deviceId);
      await audio.play();
      this.hpAudio = audio;
      this.setMixer({ hpDeviceId: deviceId });
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'Nie udało się ustawić wyjścia słuchawkowego.';
    }
  }

  startRecording(): string | null {
    if (!this.ctx) return 'Silnik audio nie jest uruchomiony.';
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    try {
      this.recorder = new MediaRecorder(this.recDest.stream, mime ? { mimeType: mime } : undefined);
    } catch (e) {
      return e instanceof Error ? e.message : 'MediaRecorder niedostępny.';
    }
    this.recChunks = [];
    this.recorder.ondataavailable = (e) => e.data.size && this.recChunks.push(e.data);
    this.recorder.start(500);
    this.setMixer({ recording: true });
    return null;
  }

  stopRecording(): Promise<Blob | null> {
    return new Promise((resolve) => {
      const r = this.recorder;
      if (!r) return resolve(null);
      r.onstop = () => {
        resolve(new Blob(this.recChunks, { type: r.mimeType || 'audio/webm' }));
        this.recorder = null;
      };
      r.stop();
      this.setMixer({ recording: false });
    });
  }

  // --------------------------------------------------------------- meters
  private peakOf(a: AnalyserNode): number {
    a.getFloatTimeDomainData(this.meterBuf);
    let m = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = Math.abs(this.meterBuf[i]);
      if (v > m) m = v;
    }
    return m;
  }

  getLevels(): { ch: [number, number]; master: [number, number] } {
    if (!this.ready) return { ch: [0, 0], master: [0, 0] };
    return {
      ch: [this.peakOf(this.nodes[0].meter), this.peakOf(this.nodes[1].meter)],
      master: [this.peakOf(this.masterMeterL), this.peakOf(this.masterMeterR)],
    };
  }

  dispose() {
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.hpAudio?.pause();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.ready = false;
  }
}
