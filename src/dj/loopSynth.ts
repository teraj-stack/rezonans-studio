/**
 * Offline synthesis for the DJ controller: renders AI loops (seamless, tail
 * folded back to the start), sampler one-shots, demo tracks, plus analysis
 * helpers (waveform peaks, BPM / first-beat estimation) and MIDI export.
 */
import { createProceduralImpulse } from '../audio/exporters';
import { AiLoop, InstrumentId, LoopNote, LoopPart } from './loopModel';

const SR = 44100;

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function noiseBuffer(ctx: BaseAudioContext, seconds = 1): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

interface VoiceCtx {
  ctx: OfflineAudioContext;
  out: AudioNode;
  noise: AudioBuffer;
}

function env(g: GainNode, t: number, a: number, d: number, s: number, hold: number, r: number, peak: number) {
  const p = g.gain;
  p.setValueAtTime(0.0001, t);
  p.linearRampToValueAtTime(peak, t + a);
  p.setTargetAtTime(peak * s, t + a, Math.max(0.005, d / 3));
  const end = t + Math.max(a + 0.005, hold);
  p.setValueAtTime(Math.max(0.0001, peak * s), end);
  p.setTargetAtTime(0.0001, end, Math.max(0.005, r / 3));
}

function oscs(v: VoiceCtx, type: OscillatorType, freq: number, detunes: number[], t: number, stop: number, dest: AudioNode) {
  for (const dt of detunes) {
    const o = v.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = dt;
    o.connect(dest);
    o.start(t);
    o.stop(stop);
  }
}

function playSynthNote(v: VoiceCtx, inst: InstrumentId, midi: number, t: number, dur: number, vel: number) {
  const { ctx } = v;
  const f = mtof(midi);
  const amp = ctx.createGain();
  amp.connect(v.out);
  const stop = t + dur + 1.6;
  switch (inst) {
    case 'sub-bass': {
      oscs(v, 'sine', f, [0], t, stop, amp);
      const tri = ctx.createGain();
      tri.gain.value = 0.25;
      tri.connect(amp);
      oscs(v, 'triangle', f, [0], t, stop, tri);
      env(amp, t, 0.004, 0.1, 0.85, dur, 0.06, 0.75 * vel);
      break;
    }
    case 'acid': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.Q.value = 14;
      flt.frequency.setValueAtTime(300 + 2600 * vel, t);
      flt.frequency.setTargetAtTime(240, t + 0.01, 0.07);
      flt.connect(amp);
      oscs(v, 'sawtooth', f, [0], t, stop, flt);
      env(amp, t, 0.003, 0.15, 0.6, dur, 0.04, 0.42 * vel);
      break;
    }
    case 'reese': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 850;
      flt.Q.value = 2;
      flt.connect(amp);
      oscs(v, 'sawtooth', f, [-14, 14, 0], t, stop, flt);
      env(amp, t, 0.01, 0.2, 0.9, dur, 0.08, 0.28 * vel);
      break;
    }
    case 'pluck': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.Q.value = 3;
      flt.frequency.setValueAtTime(5200, t);
      flt.frequency.setTargetAtTime(500, t, 0.08);
      flt.connect(amp);
      oscs(v, 'sawtooth', f, [-6, 6], t, stop, flt);
      oscs(v, 'square', f * 2, [0], t, stop, flt);
      env(amp, t, 0.002, 0.25, 0.0, Math.min(dur, 0.25), 0.15, 0.22 * vel);
      break;
    }
    case 'saw-lead': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 4200;
      flt.connect(amp);
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      lfo.frequency.value = 5.5;
      lfoG.gain.value = 9;
      lfo.connect(lfoG);
      const det = [-18, -7, 0, 7, 18];
      for (const dt of det) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = dt;
        lfoG.connect(o.detune);
        o.connect(flt);
        o.start(t);
        o.stop(stop);
      }
      lfo.start(t);
      lfo.stop(stop);
      env(amp, t, 0.01, 0.2, 0.75, dur, 0.18, 0.11 * vel);
      break;
    }
    case 'square-lead': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 3200;
      flt.connect(amp);
      oscs(v, 'square', f, [-5, 5], t, stop, flt);
      env(amp, t, 0.005, 0.15, 0.7, dur, 0.1, 0.13 * vel);
      break;
    }
    case 'chip': {
      oscs(v, 'square', f, [0], t, stop, amp);
      env(amp, t, 0.001, 0.05, 0.55, dur * 0.9, 0.02, 0.14 * vel);
      break;
    }
    case 'bell': {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      car.frequency.value = f;
      mod.frequency.value = f * 3.5;
      modG.gain.setValueAtTime(f * 4 * vel, t);
      modG.gain.setTargetAtTime(f * 0.3, t, 0.25);
      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(amp);
      car.start(t);
      mod.start(t);
      car.stop(stop);
      mod.stop(stop);
      env(amp, t, 0.002, 1.2, 0.0, Math.min(dur, 0.05), 1.0, 0.3 * vel);
      break;
    }
    case 'pad': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 1700;
      flt.connect(amp);
      oscs(v, 'sawtooth', f, [-12, -4, 4, 12], t, stop + 1, flt);
      env(amp, t, Math.min(0.35, dur * 0.4), 0.4, 0.8, dur, 0.7, 0.08 * vel);
      break;
    }
    case 'organ': {
      [1, 2, 3, 4, 6].forEach((h, i) => {
        const g = ctx.createGain();
        g.gain.value = [0.5, 0.35, 0.22, 0.15, 0.1][i];
        g.connect(amp);
        oscs(v, 'sine', f * h, [0], t, stop, g);
      });
      env(amp, t, 0.004, 0.08, 0.7, dur, 0.06, 0.32 * vel);
      break;
    }
    case 'vox': {
      const src = ctx.createGain();
      oscs(v, 'sawtooth', f, [-5, 5], t, stop, src);
      [
        [730, 6, 1],
        [1090, 8, 0.6],
        [2440, 10, 0.25],
      ].forEach(([fr, q, g]) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = fr;
        bp.Q.value = q;
        const gg = ctx.createGain();
        gg.gain.value = g;
        src.connect(bp);
        bp.connect(gg);
        gg.connect(amp);
      });
      env(amp, t, 0.03, 0.2, 0.8, dur, 0.15, 0.5 * vel);
      break;
    }
    case 'bass-808': {
      // Deep, saturated 808 sub: pitch-drop punch, long sustain, soft clip
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f * 2.2, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
      const sat = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let k = 0; k < 1024; k++) {
        const x = (k / 1023) * 2 - 1;
        curve[k] = Math.tanh(x * 2.6) / Math.tanh(2.6);
      }
      sat.curve = curve;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      o.connect(sat);
      sat.connect(lp);
      lp.connect(amp);
      o.start(t);
      o.stop(stop);
      env(amp, t, 0.002, 0.6, 0.78, dur, 0.22, 0.85 * vel);
      break;
    }
    case 'piano': {
      // Rhodes-style electric piano: sine + soft FM bell attack, tremolo
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      car.frequency.value = f;
      mod.frequency.value = f * 7;
      modG.gain.setValueAtTime(f * 1.6 * vel, t);
      modG.gain.setTargetAtTime(0, t, 0.08);
      mod.connect(modG);
      modG.connect(car.frequency);
      const trem = ctx.createGain();
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      lfo.frequency.value = 4.5;
      lfoG.gain.value = 0.18;
      lfo.connect(lfoG);
      lfoG.connect(trem.gain);
      car.connect(trem);
      trem.connect(amp);
      const h2 = ctx.createGain();
      h2.gain.value = 0.2;
      h2.connect(amp);
      oscs(v, 'sine', f * 2, [3], t, stop, h2);
      [car, mod, lfo].forEach((o) => { o.start(t); o.stop(stop); });
      env(amp, t, 0.003, 0.9, 0.35, dur, 0.35, 0.36 * vel);
      break;
    }
    case 'brass': {
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.Q.value = 1.5;
      flt.frequency.setValueAtTime(500, t);
      flt.frequency.linearRampToValueAtTime(2600 * vel + 600, t + 0.06);
      flt.frequency.setTargetAtTime(1400, t + 0.08, 0.2);
      flt.connect(amp);
      oscs(v, 'sawtooth', f, [-8, 0, 8], t, stop, flt);
      env(amp, t, 0.03, 0.2, 0.75, dur, 0.12, 0.17 * vel);
      break;
    }
    default:
      oscs(v, 'triangle', f, [0], t, stop, amp);
      env(amp, t, 0.005, 0.1, 0.6, dur, 0.1, 0.3 * vel);
  }
}

/** Classic TR-808 style kit (boom kick, snappy snare, clap, rim click, cowbell, hats). */
function play808(v: VoiceCtx, midi: number, t: number, vel: number) {
  const { ctx } = v;
  const out = ctx.createGain();
  out.gain.value = vel;
  out.connect(v.out);
  const tone = (f0: number, f1: number, sweep: number, dec: number, peak: number, type: OscillatorType = 'sine') => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + dec + 0.05);
  };
  const noiseHit = (type: BiquadFilterType, freq: number, q: number, dec: number, peak: number, at = 0) => {
    const s = ctx.createBufferSource();
    s.buffer = v.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t + at);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + dec);
    s.connect(f);
    f.connect(g);
    g.connect(out);
    s.start(t + at);
    s.stop(t + at + dec + 0.05);
  };
  switch (midi) {
    case 36: // long boom
      tone(110, 45, 0.06, 1.1, 1.0);
      tone(220, 50, 0.01, 0.03, 0.4, 'triangle');
      break;
    case 38:
      tone(238, 180, 0.03, 0.12, 0.5);
      tone(476, 330, 0.03, 0.08, 0.25);
      noiseHit('highpass', 1800, 0.7, 0.18, 0.55);
      break;
    case 39:
      [0, 0.009, 0.018, 0.027].forEach((o, k) => noiseHit('bandpass', 1100, 1.2, k === 3 ? 0.25 : 0.012, 0.75, o));
      break;
    case 37: // rim click / tongue-click style
      tone(1650, 900, 0.008, 0.035, 0.6, 'triangle');
      noiseHit('bandpass', 4200, 4, 0.012, 0.3);
      break;
    case 42:
      noiseHit('highpass', 9000, 1, 0.04, 0.32);
      break;
    case 46:
      noiseHit('highpass', 8500, 1, 0.38, 0.28);
      break;
    case 56:
      tone(540, 540, 0.01, 0.32, 0.22, 'square');
      tone(800, 800, 0.01, 0.32, 0.18, 'square');
      break;
    case 45:
      tone(130, 90, 0.15, 0.5, 0.7);
      break;
    case 50:
      tone(220, 160, 0.15, 0.4, 0.6);
      break;
    case 49:
      noiseHit('highpass', 4500, 0.6, 1.6, 0.32);
      break;
    case 51:
      noiseHit('bandpass', 7500, 2, 0.7, 0.25);
      break;
    default:
      noiseHit('bandpass', 2500, 2, 0.08, 0.3);
  }
}

export type DrumKit = 'drum-909' | 'drum-808' | 'drum-lofi';

export function playDrum(v: VoiceCtx, kit: DrumKit, midi: number, t: number, vel: number) {
  const { ctx } = v;
  const lofi = kit === 'drum-lofi';
  if (kit === 'drum-808') {
    play808(v, midi, t, vel);
    return;
  }
  const out = ctx.createGain();
  out.gain.value = vel;
  if (lofi) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 6000;
    out.connect(lp);
    lp.connect(v.out);
  } else out.connect(v.out);

  const noiseHit = (type: BiquadFilterType, freq: number, q: number, dec: number, peak: number) => {
    const s = ctx.createBufferSource();
    s.buffer = v.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    s.connect(f);
    f.connect(g);
    g.connect(out);
    s.start(t);
    s.stop(t + dec + 0.05);
  };
  const tone = (f0: number, f1: number, sweep: number, dec: number, peak: number, type: OscillatorType = 'sine') => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + dec + 0.05);
  };

  switch (midi) {
    case 36:
      tone(lofi ? 120 : 165, lofi ? 48 : 44, 0.09, lofi ? 0.35 : 0.5, 1.0);
      noiseHit('highpass', 3000, 0.7, 0.012, 0.25);
      break;
    case 38:
      tone(220, 160, 0.05, 0.14, 0.45, 'triangle');
      noiseHit('bandpass', 1900, 0.8, lofi ? 0.16 : 0.22, 0.65);
      break;
    case 39:
      [0, 0.011, 0.022].forEach((o) => {
        const s = ctx.createBufferSource();
        s.buffer = v.noise;
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 1300;
        f.Q.value = 1.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.7, t + o);
        g.gain.exponentialRampToValueAtTime(0.0001, t + o + (o === 0.022 ? 0.2 : 0.02));
        s.connect(f);
        f.connect(g);
        g.connect(out);
        s.start(t + o);
        s.stop(t + o + 0.25);
      });
      break;
    case 42:
      noiseHit('highpass', 8000, 0.8, 0.045, 0.35);
      break;
    case 46:
      noiseHit('highpass', 7000, 0.8, 0.32, 0.3);
      break;
    case 37:
      tone(1700, 1200, 0.01, 0.04, 0.4, 'square');
      break;
    case 45:
      tone(140, 80, 0.2, 0.4, 0.7);
      break;
    case 50:
      tone(240, 140, 0.2, 0.32, 0.6);
      break;
    case 49:
      noiseHit('highpass', 5000, 0.5, 1.4, 0.35);
      break;
    case 51:
      noiseHit('bandpass', 9000, 2, 0.6, 0.25);
      tone(3100, 3000, 0.1, 0.5, 0.05, 'square');
      break;
    case 56:
      tone(560, 560, 0.01, 0.25, 0.25, 'square');
      tone(845, 845, 0.01, 0.25, 0.2, 'square');
      break;
    default:
      noiseHit('bandpass', 2500, 2, 0.08, 0.3);
  }
}

/** Renders an AI loop to a seamless AudioBuffer of exactly bars * 4 beats. */
export async function renderLoop(loop: AiLoop, opts: { soloPartId?: string } = {}): Promise<AudioBuffer> {
  const stepSec = 60 / loop.bpm / 4;
  const loopSec = loop.bars * 16 * stepSec;
  const tail = 2.5;
  const len = Math.ceil(loopSec * SR);
  const ctx = new OfflineAudioContext(2, len + Math.ceil(tail * SR), SR);

  const master = ctx.createDynamicsCompressor();
  master.threshold.value = -14;
  master.ratio.value = 3;
  master.attack.value = 0.005;
  master.release.value = 0.12;
  const mGain = ctx.createGain();
  mGain.gain.value = 0.9;
  master.connect(mGain);
  mGain.connect(ctx.destination);

  const reverb = ctx.createConvolver();
  reverb.buffer = createProceduralImpulse(ctx, 1.6, 4200);
  const revRet = ctx.createGain();
  revRet.gain.value = 0.55;
  reverb.connect(revRet);
  revRet.connect(master);

  const delay = ctx.createDelay(2);
  delay.delayTime.value = stepSec * 3;
  const fb = ctx.createGain();
  fb.gain.value = 0.32;
  const dlp = ctx.createBiquadFilter();
  dlp.type = 'lowpass';
  dlp.frequency.value = 3200;
  delay.connect(dlp);
  dlp.connect(fb);
  fb.connect(delay);
  const dRet = ctx.createGain();
  dRet.gain.value = 0.45;
  dlp.connect(dRet);
  dRet.connect(master);

  const noise = noiseBuffer(ctx, 1.5);
  const swing = loop.swing ?? 0;

  if (loop.crackle) {
    // vinyl crackle: sparse random clicks + band-limited hiss, spanning the whole loop
    const cb = ctx.createBuffer(1, len, SR);
    const cd = cb.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += 0.08 * ((Math.random() * 2 - 1) - lp);
      cd[i] = lp * 0.05;
      if (Math.random() < 0.00035) {
        const amp = (Math.random() * 0.5 + 0.2) * (Math.random() < 0.5 ? -1 : 1);
        for (let k = 0; k < 30 && i + k < len; k++) cd[i + k] += amp * Math.exp(-k / 5);
      }
    }
    const cs = ctx.createBufferSource();
    cs.buffer = cb;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const cg = ctx.createGain();
    cg.gain.value = 0.35;
    cs.connect(hp);
    hp.connect(cg);
    cg.connect(mGain);
    cs.start(0);
  }

  for (const part of loop.parts) {
    if (part.muted) continue;
    if (opts.soloPartId && part.id !== opts.soloPartId) continue;
    const bus = ctx.createGain();
    bus.gain.value = part.gain ?? 1;
    bus.connect(master);
    const rvSend = ctx.createGain();
    rvSend.gain.value = { pad: 0.5, chords: 0.25, lead: 0.22, arp: 0.2, bass: 0, drums: 0.05 }[part.role];
    bus.connect(rvSend);
    rvSend.connect(reverb);
    if (part.role === 'lead' || part.role === 'arp') {
      const dSend = ctx.createGain();
      dSend.gain.value = 0.22;
      bus.connect(dSend);
      dSend.connect(delay);
    }
    const v: VoiceCtx = { ctx, out: bus, noise };
    for (const n of part.notes) {
      const swingOff = n.step % 2 === 1 ? swing * stepSec * 0.5 : 0;
      const t = n.step * stepSec + swingOff + 0.0005;
      if (part.role === 'drums') {
        playDrum(v, part.instrument === 'drum-lofi' || part.instrument === 'drum-808' ? part.instrument : 'drum-909', n.midi, t, n.vel);
      } else {
        playSynthNote(v, part.instrument, n.midi, t, Math.max(0.04, n.len * stepSec * 0.95), n.vel);
      }
    }
  }

  const rendered = await ctx.startRendering();
  // Fold tail back to the start so the loop is seamless
  const outBuf = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: SR });
  for (let ch = 0; ch < 2; ch++) {
    const src = rendered.getChannelData(ch);
    const dst = outBuf.getChannelData(ch);
    dst.set(src.subarray(0, len));
    for (let i = len; i < src.length; i++) {
      dst[(i - len) % len] += src[i];
    }
  }
  normalize(outBuf, 0.89);
  return outBuf;
}

export function normalize(buf: AudioBuffer, target = 0.9) {
  let peak = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  }
  if (peak < 1e-5) return;
  const g = target / peak;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= g;
  }
}

/** Tile a loop buffer N times (used to build demo / deck tracks from loops). */
export function tileBuffer(buf: AudioBuffer, times: number): AudioBuffer {
  const out = new AudioBuffer({ length: buf.length * times, numberOfChannels: 2, sampleRate: buf.sampleRate });
  for (let ch = 0; ch < 2; ch++) {
    const src = buf.getChannelData(Math.min(ch, buf.numberOfChannels - 1));
    const dst = out.getChannelData(ch);
    for (let k = 0; k < times; k++) dst.set(src, k * buf.length);
  }
  return out;
}

/** Sampler one-shots synthesized offline. */
export const ONE_SHOT_DEFS: { id: string; name: string }[] = [
  { id: 'kick', name: 'Kick 909' },
  { id: 'snare', name: 'Snare' },
  { id: 'clap', name: 'Clap' },
  { id: 'hat', name: 'Open Hat' },
  { id: 'horn', name: 'Air Horn' },
  { id: 'siren', name: 'Syrena' },
  { id: 'scratch', name: 'Vox „Ahh”' },
  { id: 'impact', name: 'Sub Drop' },
  { id: 'laser', name: 'Laser' },
  { id: 'rewind', name: 'Rewind' },
  { id: 'crash', name: 'Crash' },
  { id: 'chord', name: 'Stab Akord' },
  { id: 'kick808', name: '808 Boom' },
  { id: 'cowbell', name: '808 Cowbell' },
  { id: 'rimclick', name: 'Rim Click' },
  { id: 'orch', name: 'Orchestra Hit' },
  { id: 'babyscratch', name: 'Baby Scratch' },
  { id: 'brassstab', name: 'Brass Stab' },
  { id: 'rhodes', name: 'Rhodes Akord' },
  { id: 'vinylstop', name: 'Vinyl Stop' },
];

export async function renderOneShot(id: string): Promise<AudioBuffer> {
  const dur = ({ horn: 1.4, siren: 2.2, impact: 2.2, rewind: 1.3, crash: 1.8, chord: 1.2, scratch: 0.9, kick808: 1.4, orch: 1.3, rhodes: 2, vinylstop: 1.2, babyscratch: 0.8 } as Record<string, number>)[id] ?? 0.8;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * SR), SR);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const v: VoiceCtx = { ctx, out, noise: noiseBuffer(ctx, 2.5) };
  const t = 0.001;
  switch (id) {
    case 'kick': playDrum(v, 'drum-909', 36, t, 1); break;
    case 'snare': playDrum(v, 'drum-909', 38, t, 1); break;
    case 'clap': playDrum(v, 'drum-909', 39, t, 1); break;
    case 'hat': playDrum(v, 'drum-909', 46, t, 1); break;
    case 'crash': playDrum(v, 'drum-909', 49, t, 1); break;
    case 'horn': {
      [0, 0.18, 0.36, 0.54].forEach((o, i) => {
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, o);
        g.gain.linearRampToValueAtTime(0.18, o + 0.02);
        g.gain.setValueAtTime(0.18, o + (i === 3 ? 0.7 : 0.13));
        g.gain.linearRampToValueAtTime(0.0001, o + (i === 3 ? 0.85 : 0.16));
        g.connect(out);
        [466, 587, 698].forEach((f) => {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f * 0.94, o);
          osc.frequency.linearRampToValueAtTime(f, o + 0.04);
          osc.connect(g);
          osc.start(o);
          osc.stop(o + 0.9);
        });
      });
      break;
    }
    case 'siren': {
      const o = ctx.createOscillator();
      o.type = 'square';
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 2.2;
      lg.gain.value = 380;
      o.frequency.value = 900;
      lfo.connect(lg);
      lg.connect(o.frequency);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.12, 0);
      g.gain.linearRampToValueAtTime(0.0001, dur);
      const lp = ctx.createBiquadFilter();
      lp.frequency.value = 2500;
      o.connect(lp);
      lp.connect(g);
      g.connect(out);
      o.start(0); lfo.start(0); o.stop(dur); lfo.stop(dur);
      break;
    }
    case 'scratch': {
      const src = ctx.createGain();
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(180, 0);
      o.frequency.linearRampToValueAtTime(320, 0.2);
      o.frequency.linearRampToValueAtTime(140, 0.6);
      o.connect(src);
      [[750, 5, 1], [1150, 7, 0.6], [2500, 9, 0.2]].forEach(([fr, q, gg]) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = fr;
        bp.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = gg;
        src.connect(bp); bp.connect(g); g.connect(out);
      });
      out.gain.setValueAtTime(0.0001, 0);
      out.gain.linearRampToValueAtTime(1.6, 0.03);
      out.gain.setValueAtTime(1.6, 0.5);
      out.gain.linearRampToValueAtTime(0.0001, 0.8);
      o.start(0); o.stop(0.85);
      break;
    }
    case 'impact': {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(110, 0);
      o.frequency.exponentialRampToValueAtTime(28, 1.8);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.9, 0);
      g.gain.exponentialRampToValueAtTime(0.0001, 2.1);
      o.connect(g); g.connect(out);
      o.start(0); o.stop(2.2);
      playDrum(v, 'drum-909', 49, t, 0.6);
      break;
    }
    case 'laser': {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(3200, 0);
      o.frequency.exponentialRampToValueAtTime(90, 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.25, 0);
      g.gain.exponentialRampToValueAtTime(0.0001, 0.4);
      o.connect(g); g.connect(out);
      o.start(0); o.stop(0.45);
      break;
    }
    case 'rewind': {
      const s = ctx.createBufferSource();
      s.buffer = v.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3;
      bp.frequency.setValueAtTime(300, 0);
      bp.frequency.exponentialRampToValueAtTime(5000, 1.1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(0.8, 0.9);
      g.gain.linearRampToValueAtTime(0.0001, 1.25);
      s.connect(bp); bp.connect(g); g.connect(out);
      s.start(0); s.stop(1.3);
      break;
    }
    case 'chord': {
      [57, 60, 64, 67].forEach((m) => playSynthNote(v, 'organ', m, t, 0.25, 0.9));
      break;
    }
    case 'kick808': play808(v, 36, t, 1); break;
    case 'cowbell': play808(v, 56, t, 1); break;
    case 'rimclick': play808(v, 37, t, 1); break;
    case 'orch': {
      [45, 52, 57, 60, 64, 69].forEach((m) => playSynthNote(v, 'brass', m, t, 0.12, 1));
      [57, 64].forEach((m) => playSynthNote(v, 'saw-lead', m, t, 0.1, 1));
      playDrum(v, 'drum-909', 49, t, 0.5);
      playDrum(v, 'drum-909', 36, t, 0.7);
      break;
    }
    case 'brassstab': [58, 62, 65, 70].forEach((m) => playSynthNote(v, 'brass', m, t, 0.22, 1)); break;
    case 'rhodes': [57, 60, 64, 67, 71].forEach((m) => playSynthNote(v, 'piano', m, t, 1.2, 0.8)); break;
    case 'babyscratch': {
      // forward-back-forward pitch motion of a vocal 'ahh' on a record
      const src = ctx.createGain();
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const pts = [[0, 90], [0.12, 420], [0.22, 60], [0.36, 380], [0.5, 80], [0.62, 300], [0.72, 40]];
      pts.forEach(([tt, fr], k) => (k === 0 ? o.frequency.setValueAtTime(fr, tt) : o.frequency.linearRampToValueAtTime(fr, tt)));
      o.connect(src);
      [[700, 4, 1], [1200, 6, 0.6], [2600, 8, 0.25]].forEach(([fr, q, gg]) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = fr;
        bp.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = gg;
        src.connect(bp); bp.connect(g); g.connect(out);
      });
      out.gain.setValueAtTime(0.0001, 0);
      pts.forEach(([tt], k) => out.gain.linearRampToValueAtTime(k % 2 ? 1.8 : 0.15, tt));
      o.start(0); o.stop(0.78);
      break;
    }
    case 'vinylstop': {
      [57, 64, 69].forEach((m) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(mtof(m), 0);
        osc.frequency.exponentialRampToValueAtTime(mtof(m) * 0.08, 1.0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.15, 0);
        g.gain.linearRampToValueAtTime(0.0001, 1.1);
        const lp = ctx.createBiquadFilter();
        lp.frequency.setValueAtTime(3000, 0);
        lp.frequency.exponentialRampToValueAtTime(200, 1.0);
        osc.connect(lp); lp.connect(g); g.connect(out);
        osc.start(0); osc.stop(1.15);
      });
      break;
    }
  }
  const buf = await ctx.startRendering();
  normalize(buf, 0.85);
  return buf;
}

/** Overview peaks (max abs) for waveform drawing. */
export function computePeaks(buf: AudioBuffer, bins: number): Float32Array {
  const L = buf.getChannelData(0);
  const R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  const out = new Float32Array(bins);
  const per = Math.max(1, Math.floor(L.length / bins));
  for (let b = 0; b < bins; b++) {
    let m = 0;
    const start = b * per;
    const end = Math.min(L.length, start + per);
    for (let i = start; i < end; i += 4) {
      const v = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      if (v > m) m = v;
    }
    out[b] = m;
  }
  return out;
}

/** Three-band energy (low/mid/high) per bin, for a colour waveform. */
export function computeBandPeaks(buf: AudioBuffer, binSec = 1 / 150): { low: Float32Array; high: Float32Array; amp: Float32Array } {
  const L = buf.getChannelData(0);
  const sr = buf.sampleRate;
  const per = Math.max(32, Math.floor(sr * binSec));
  const bins = Math.ceil(L.length / per);
  const low = new Float32Array(bins);
  const high = new Float32Array(bins);
  const amp = new Float32Array(bins);
  let lp = 0;
  const a = 1 - Math.exp((-2 * Math.PI * 200) / sr);
  for (let b = 0; b < bins; b++) {
    let lo = 0, hi = 0, mx = 0;
    const s = b * per;
    const e = Math.min(L.length, s + per);
    for (let i = s; i < e; i++) {
      const x = L[i];
      lp += a * (x - lp);
      lo += Math.abs(lp);
      hi += Math.abs(x - lp);
      if (Math.abs(x) > mx) mx = Math.abs(x);
    }
    const n = Math.max(1, e - s);
    low[b] = lo / n;
    high[b] = hi / n;
    amp[b] = mx;
  }
  return { low, high, amp };
}

/** Simple onset-autocorrelation BPM and first-beat estimate. */
export function estimateBpm(buf: AudioBuffer): { bpm: number; firstBeat: number } {
  const sr = buf.sampleRate;
  const L = buf.getChannelData(0);
  const maxLen = Math.min(L.length, sr * 60);
  const hop = 512;
  const frames = Math.floor(maxLen / hop);
  if (frames < 64) return { bpm: 120, firstBeat: 0 };
  const energy = new Float32Array(frames);
  let lp = 0;
  const a = 1 - Math.exp((-2 * Math.PI * 180) / sr);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = f * hop; i < f * hop + hop; i++) {
      lp += a * (L[i] - lp);
      e += lp * lp + 0.25 * L[i] * L[i];
    }
    energy[f] = Math.sqrt(e / hop);
  }
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) onset[f] = Math.max(0, energy[f] - energy[f - 1]);
  const fps = sr / hop;
  let bestLag = 0;
  let best = -1;
  const minLag = Math.floor((fps * 60) / 180);
  const maxLag = Math.ceil((fps * 60) / 70);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let f = lag; f < frames; f++) s += onset[f] * onset[f - lag];
    // mild preference toward 120-130 BPM
    const bpm = (60 * fps) / lag;
    s *= 1 - Math.min(0.25, Math.abs(bpm - 125) / 400);
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  let bpm = (60 * fps) / Math.max(1, bestLag);
  while (bpm < 85) bpm *= 2;
  while (bpm > 175) bpm /= 2;
  bpm = Math.round(bpm * 10) / 10;
  // first beat: phase maximizing onset sum
  const beatFrames = (60 / bpm) * fps;
  let bestPhase = 0;
  let bestSum = -1;
  for (let p = 0; p < beatFrames; p++) {
    let s = 0;
    for (let k = p; k < frames; k += beatFrames) s += onset[Math.floor(k)];
    if (s > bestSum) {
      bestSum = s;
      bestPhase = p;
    }
  }
  return { bpm, firstBeat: (bestPhase * hop) / sr };
}

function vlq(v: number): number[] {
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

/** Multi-track Type-1 MIDI file of an AI loop. */
export function loopToMidi(loop: AiLoop): Blob {
  const ppq = 480;
  const t16 = ppq / 4;
  const tracks: number[][] = [];
  const tempo = Math.round(60000000 / loop.bpm);
  tracks.push([0, 0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]);
  loop.parts.forEach((p: LoopPart, idx) => {
    const ch = p.role === 'drums' ? 9 : idx % 9;
    const ev: { tick: number; bytes: number[] }[] = [];
    p.notes.forEach((n: LoopNote) => {
      ev.push({ tick: n.step * t16, bytes: [0x90 | ch, n.midi, Math.round(n.vel * 127)] });
      ev.push({ tick: (n.step + n.len) * t16 - 1, bytes: [0x80 | ch, n.midi, 0] });
    });
    ev.sort((a, b) => a.tick - b.tick || (a.bytes[0] & 0xf0) - (b.bytes[0] & 0xf0));
    const name = Array.from(new TextEncoder().encode(`${p.role} (${p.instrument})`));
    const data: number[] = [0, 0xff, 0x03, name.length, ...name];
    let last = 0;
    for (const e of ev) {
      data.push(...vlq(Math.max(0, e.tick - last)), ...e.bytes);
      last = Math.max(last, e.tick);
    }
    data.push(0, 0xff, 0x2f, 0);
    tracks.push(data);
  });
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (ppq >> 8) & 255, ppq & 255];
  const chunks: number[] = [...header];
  for (const tr of tracks) {
    const l = tr.length;
    chunks.push(0x4d, 0x54, 0x72, 0x6b, (l >>> 24) & 255, (l >>> 16) & 255, (l >>> 8) & 255, l & 255, ...tr);
  }
  return new Blob([new Uint8Array(chunks)], { type: 'audio/midi' });
}
