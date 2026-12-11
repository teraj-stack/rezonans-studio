/**
 * Per-channel effect units for the DJ mixer:
 *  - FxUnit: BEAT FX / PAD FX (delay, echo, ping-pong, reverb, flanger, phaser,
 *    filter, trans; roll is executed by the deck worklet) + RELEASE FX echo.
 *  - CfxUnit: one-knob COLOR FX (filter / echo / noise / space / crush), with
 *    SMART CFX combo mode.
 */
import { createProceduralImpulse } from '../audio/exporters';

export type BeatFxType = 'delay' | 'echo' | 'pingpong' | 'reverb' | 'flanger' | 'phaser' | 'filter' | 'trans' | 'roll';

export const BEAT_FX_LIST: { id: BeatFxType; label: string }[] = [
  { id: 'delay', label: 'DELAY' },
  { id: 'echo', label: 'ECHO' },
  { id: 'pingpong', label: 'PING PONG' },
  { id: 'reverb', label: 'REVERB' },
  { id: 'flanger', label: 'FLANGER' },
  { id: 'phaser', label: 'PHASER' },
  { id: 'filter', label: 'FILTER' },
  { id: 'trans', label: 'TRANS' },
  { id: 'roll', label: 'ROLL' },
];

export const BEAT_FRACTIONS = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2, 4, 8, 16];

export function fracLabel(f: number): string {
  if (f >= 1) return String(f);
  if (Math.abs(f - 0.75) < 1e-6) return '3/4';
  return `1/${Math.round(1 / f)}`;
}

export class FxUnit {
  readonly input: GainNode;
  readonly output: GainNode;
  private ctx: AudioContext;
  private pre: GainNode;
  private dry: GainNode;
  private send: GainNode;
  private wet: GainNode;
  private inline: AudioNode;
  private nodes: AudioNode[] = [];
  private oscs: OscillatorNode[] = [];
  private params: Record<string, AudioParam | undefined> = {};
  private reverbImpulse: AudioBuffer;
  // release FX echo
  private relSend: GainNode;
  private relDelay: DelayNode;
  type: BeatFxType = 'echo';
  on = false;
  depth = 0.5;
  beatSec = 0.5;
  frac = 1;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.pre = ctx.createGain();
    this.dry = ctx.createGain();
    this.send = ctx.createGain();
    this.wet = ctx.createGain();
    this.inline = ctx.createGain();
    this.input.connect(this.pre);
    this.dry.connect(this.output);
    this.wet.connect(this.output);
    this.reverbImpulse = createProceduralImpulse(ctx, 3.2, 5200);

    this.relSend = ctx.createGain();
    this.relSend.gain.value = 0;
    this.relDelay = ctx.createDelay(4);
    const relFb = ctx.createGain();
    relFb.gain.value = 0.62;
    const relLp = ctx.createBiquadFilter();
    relLp.type = 'lowpass';
    relLp.frequency.value = 2600;
    this.pre.connect(this.relSend);
    this.relSend.connect(this.relDelay);
    this.relDelay.connect(relLp);
    relLp.connect(relFb);
    relFb.connect(this.relDelay);
    relLp.connect(this.output);

    this.build();
  }

  setType(t: BeatFxType) {
    if (t === this.type) return;
    this.type = t;
    this.build();
  }

  private teardown() {
    try { this.pre.disconnect(this.inline); } catch { /* noop */ }
    try { this.pre.disconnect(this.send); } catch { /* noop */ }
    try { this.inline.disconnect(); } catch { /* noop */ }
    try { this.send.disconnect(); } catch { /* noop */ }
    this.oscs.forEach((o) => { try { o.stop(); } catch { /* noop */ } });
    this.nodes.forEach((n) => { try { n.disconnect(); } catch { /* noop */ } });
    this.nodes = [];
    this.oscs = [];
    this.params = {};
  }

  private lfo(freq: number, type: OscillatorType = 'sine'): { osc: OscillatorNode; amt: GainNode } {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const amt = this.ctx.createGain();
    amt.gain.value = 0;
    osc.connect(amt);
    osc.start();
    this.oscs.push(osc);
    this.nodes.push(osc, amt);
    return { osc, amt };
  }

  private build() {
    this.teardown();
    const c = this.ctx;
    // reconnect pre -> send (re-added after teardown)
    let inline: AudioNode = c.createGain();
    switch (this.type) {
      case 'delay':
      case 'echo': {
        const d = c.createDelay(8);
        const fb = c.createGain();
        fb.gain.value = this.type === 'echo' ? 0.58 : 0.32;
        this.send.connect(d);
        if (this.type === 'echo') {
          const lp = c.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 2800;
          const hp = c.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.value = 280;
          d.connect(lp); lp.connect(hp); hp.connect(fb); hp.connect(this.wet);
          this.nodes.push(lp, hp);
        } else {
          d.connect(fb); d.connect(this.wet);
        }
        fb.connect(d);
        this.nodes.push(d, fb);
        this.params.time = d.delayTime;
        break;
      }
      case 'pingpong': {
        const mono = c.createGain();
        mono.channelCount = 1;
        mono.channelCountMode = 'explicit';
        const dL = c.createDelay(8);
        const dR = c.createDelay(8);
        const fb = c.createGain();
        fb.gain.value = 0.5;
        const merger = c.createChannelMerger(2);
        this.send.connect(mono);
        mono.connect(dL);
        dL.connect(merger, 0, 0);
        dL.connect(dR);
        dR.connect(merger, 0, 1);
        dR.connect(fb);
        fb.connect(dL);
        merger.connect(this.wet);
        this.nodes.push(mono, dL, dR, fb, merger);
        this.params.time = dL.delayTime;
        this.params.time2 = dR.delayTime;
        break;
      }
      case 'reverb': {
        const conv = c.createConvolver();
        conv.buffer = this.reverbImpulse;
        const hp = c.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 220;
        this.send.connect(hp);
        hp.connect(conv);
        conv.connect(this.wet);
        this.nodes.push(conv, hp);
        break;
      }
      case 'flanger': {
        const d = c.createDelay(0.05);
        d.delayTime.value = 0.004;
        const fb = c.createGain();
        fb.gain.value = 0.65;
        const { osc, amt } = this.lfo(1);
        amt.connect(d.delayTime);
        this.send.connect(d);
        d.connect(fb);
        fb.connect(d);
        d.connect(this.wet);
        this.nodes.push(d, fb);
        this.params.lfoFreq = osc.frequency;
        this.params.lfoAmt = amt.gain;
        break;
      }
      case 'phaser': {
        const { osc, amt } = this.lfo(1);
        let prev: AudioNode = this.send;
        const aps: BiquadFilterNode[] = [];
        for (let i = 0; i < 6; i++) {
          const ap = c.createBiquadFilter();
          ap.type = 'allpass';
          ap.frequency.value = 600 + i * 250;
          ap.Q.value = 0.6;
          amt.connect(ap.frequency);
          prev.connect(ap);
          prev = ap;
          aps.push(ap);
        }
        const fb = c.createGain();
        fb.gain.value = 0.45;
        prev.connect(fb);
        fb.connect(aps[0]);
        prev.connect(this.wet);
        this.nodes.push(...aps, fb);
        this.params.lfoFreq = osc.frequency;
        this.params.lfoAmt = amt.gain;
        break;
      }
      case 'filter': {
        const f = c.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 20000;
        const { osc, amt } = this.lfo(1, 'triangle');
        amt.connect(f.frequency);
        inline = f;
        this.params.filterFreq = f.frequency;
        this.params.filterQ = f.Q;
        this.params.lfoFreq = osc.frequency;
        this.params.lfoAmt = amt.gain;
        break;
      }
      case 'trans': {
        const g = c.createGain();
        const { osc, amt } = this.lfo(1, 'square');
        amt.connect(g.gain);
        inline = g;
        this.params.transBase = g.gain;
        this.params.lfoFreq = osc.frequency;
        this.params.lfoAmt = amt.gain;
        break;
      }
      case 'roll':
        break;
    }
    this.inline = inline;
    this.nodes.push(inline);
    this.pre.connect(inline);
    inline.connect(this.dry);
    this.pre.connect(this.send);
    this.update();
  }

  update(patch?: Partial<Pick<FxUnit, 'on' | 'depth' | 'beatSec' | 'frac'>>) {
    if (patch) Object.assign(this, patch);
    const t = this.ctx.currentTime;
    const tc = 0.015;
    const period = Math.max(0.01, this.beatSec * this.frac);
    const on = this.on && this.type !== 'roll';
    const d = this.depth;
    const set = (p: AudioParam | undefined, v: number, time = tc) => p && p.setTargetAtTime(v, t, time);

    switch (this.type) {
      case 'delay':
      case 'echo':
      case 'pingpong':
        set(this.params.time, Math.min(7.9, period), 0.05);
        set(this.params.time2, Math.min(7.9, period), 0.05);
        set(this.send.gain, on ? 1 : 0);
        set(this.wet.gain, d * 0.95);
        set(this.dry.gain, 1);
        break;
      case 'reverb':
        set(this.send.gain, on ? 1 : 0);
        set(this.wet.gain, d * 1.1);
        set(this.dry.gain, on ? 1 - d * 0.35 : 1);
        break;
      case 'flanger':
      case 'phaser':
        set(this.params.lfoFreq, 1 / period);
        set(this.params.lfoAmt, this.type === 'flanger' ? 0.0032 : 520);
        set(this.send.gain, on ? 1 : 0);
        set(this.wet.gain, on ? 0.5 + d * 0.5 : 0);
        set(this.dry.gain, on ? 1 - d * 0.35 : 1);
        break;
      case 'filter':
        set(this.params.lfoFreq, 1 / period);
        set(this.params.filterFreq, on ? 1400 : 20000);
        set(this.params.lfoAmt, on ? 600 + d * 900 : 0);
        set(this.params.filterQ, on ? 1 + d * 9 : 0.7);
        set(this.send.gain, 0);
        set(this.wet.gain, 0);
        set(this.dry.gain, 1);
        break;
      case 'trans':
        set(this.params.lfoFreq, 1 / period, 0.005);
        set(this.params.transBase, on ? 1 - 0.5 * d : 1, 0.005);
        set(this.params.lfoAmt, on ? 0.5 * d : 0, 0.005);
        set(this.send.gain, 0);
        set(this.wet.gain, 0);
        set(this.dry.gain, 1);
        break;
      case 'roll':
        set(this.send.gain, 0);
        set(this.wet.gain, 0);
        set(this.dry.gain, 1);
        break;
    }
  }

  /** RELEASE FX: cut the dry signal and let a dub-echo tail ring out. */
  release(beatSec: number) {
    const t = this.ctx.currentTime;
    this.relDelay.delayTime.setValueAtTime(Math.min(3.9, beatSec * 0.75), t);
    this.relSend.gain.cancelScheduledValues(t);
    this.relSend.gain.setValueAtTime(1, t);
    this.relSend.gain.setTargetAtTime(0, t + beatSec * 0.5, 0.02);
    this.dry.gain.cancelScheduledValues(t);
    this.dry.gain.setValueAtTime(this.dry.gain.value, t);
    this.dry.gain.linearRampToValueAtTime(0, t + 0.03);
    this.dry.gain.setValueAtTime(0, t + beatSec * 4);
    this.dry.gain.linearRampToValueAtTime(1, t + beatSec * 4 + 0.4);
    this.on = false;
    // keep send closed for the active effect
    this.send.gain.setTargetAtTime(0, t, 0.01);
  }
}

export type CfxMode = 'filter' | 'echo' | 'noise' | 'space' | 'crush';
export const CFX_MODES: { id: CfxMode; label: string }[] = [
  { id: 'filter', label: 'FILTER' },
  { id: 'echo', label: 'DUB ECHO' },
  { id: 'noise', label: 'NOISE' },
  { id: 'space', label: 'SPACE' },
  { id: 'crush', label: 'CRUSH' },
];

function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const steps = Math.pow(2, bits);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}

export class CfxUnit {
  readonly input: GainNode;
  readonly output: GainNode;
  private ctx: AudioContext;
  private hpf: BiquadFilterNode;
  private lpf: BiquadFilterNode;
  private crush: WaveShaperNode;
  private noiseGain: GainNode;
  private echoSend: GainNode;
  private echoDelay: DelayNode;
  private spaceSend: GainNode;

  constructor(ctx: AudioContext, noise: AudioBuffer, impulse: AudioBuffer) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.hpf = ctx.createBiquadFilter();
    this.hpf.type = 'highpass';
    this.hpf.frequency.value = 10;
    this.lpf = ctx.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.frequency.value = 22000;
    this.crush = ctx.createWaveShaper();
    this.input.connect(this.crush);
    this.crush.connect(this.hpf);
    this.hpf.connect(this.lpf);
    this.lpf.connect(this.output);

    const ns = ctx.createBufferSource();
    ns.buffer = noise;
    ns.loop = true;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0;
    ns.connect(this.noiseGain);
    this.noiseGain.connect(this.hpf);
    ns.start();

    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.echoDelay = ctx.createDelay(4);
    this.echoDelay.delayTime.value = 0.375;
    const fb = ctx.createGain();
    fb.gain.value = 0.55;
    const elp = ctx.createBiquadFilter();
    elp.type = 'bandpass';
    elp.frequency.value = 1200;
    elp.Q.value = 0.6;
    this.lpf.connect(this.echoSend);
    this.echoSend.connect(this.echoDelay);
    this.echoDelay.connect(elp);
    elp.connect(fb);
    fb.connect(this.echoDelay);
    elp.connect(this.output);

    this.spaceSend = ctx.createGain();
    this.spaceSend.gain.value = 0;
    const conv = ctx.createConvolver();
    conv.buffer = impulse;
    this.lpf.connect(this.spaceSend);
    this.spaceSend.connect(conv);
    conv.connect(this.output);
  }

  set(v: number, mode: CfxMode, smart: boolean, beatSec: number) {
    const t = this.ctx.currentTime;
    const tc = 0.02;
    const a = Math.abs(v) < 0.03 ? 0 : (Math.abs(v) - 0.03) / 0.97;
    const neg = v < 0;
    const filterOn = mode === 'filter' || mode === 'crush' || mode === 'echo' || smart || mode === 'noise';
    // filter
    const lpFreq = neg && filterOn ? 22000 * Math.pow(150 / 22000, a) : 22000;
    const hpFreq = !neg && filterOn ? 10 * Math.pow(9000 / 10, a) : 10;
    this.lpf.frequency.setTargetAtTime(lpFreq, t, tc);
    this.hpf.frequency.setTargetAtTime(hpFreq, t, tc);
    const q = smart ? 1 + a * 9 : 0.9 + a * 2.5;
    this.lpf.Q.setTargetAtTime(q, t, tc);
    this.hpf.Q.setTargetAtTime(q, t, tc);
    // echo
    this.echoDelay.delayTime.setTargetAtTime(Math.min(3.9, beatSec * 0.75), t, 0.05);
    const echoAmt = mode === 'echo' || smart ? a * 0.9 : 0;
    this.echoSend.gain.setTargetAtTime(echoAmt, t, tc);
    // noise
    const noiseAmt = mode === 'noise' ? a * 0.22 : smart ? a * 0.06 : 0;
    this.noiseGain.gain.setTargetAtTime(noiseAmt, t, tc);
    // space
    const spaceAmt = mode === 'space' || smart ? a * 1.2 : 0;
    this.spaceSend.gain.setTargetAtTime(spaceAmt, t, tc);
    // crush
    if (mode === 'crush' && a > 0.02) {
      const bits = Math.max(2, Math.round(12 - a * 10));
      if ((this.crush as WaveShaperNode & { _bits?: number })._bits !== bits) {
        this.crush.curve = crushCurve(bits);
        (this.crush as WaveShaperNode & { _bits?: number })._bits = bits;
      }
    } else if (this.crush.curve) {
      this.crush.curve = null;
      (this.crush as WaveShaperNode & { _bits?: number })._bits = undefined;
    }
  }
}
