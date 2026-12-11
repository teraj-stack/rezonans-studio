import {
  EnvelopeParams,
  RecordedMidiEvent,
  SequencerStep,
  SpatialParams,
  SynthParams,
  VstPlugin,
} from '../types/synth';
import { midiToFreq } from '../data/bassPresets';

function getPluginParam(rack: VstPlugin[], pluginId: string, key: string, fallback: number): number {
  const plugin = rack.find((p) => p.id === pluginId);
  if (!plugin || !plugin.enabled) return fallback;
  const param = plugin.params.find((pr) => pr.key === key);
  return param ? param.value : fallback;
}

export function createSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const k = Math.max(0.001, drive * 42);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = drive <= 0.001 ? x : ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

export function createProceduralImpulse(
  ctx: BaseAudioContext,
  decaySec: number,
  dampHz: number
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(sampleRate * Math.min(6, Math.max(0.25, decaySec))));
  const impulse = ctx.createBuffer(2, length, sampleRate);
  const alpha = Math.min(0.99, Math.max(0.05, dampHz / (sampleRate * 0.5)));

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.35);
      const white = Math.random() * 2 - 1;
      lp = lp + alpha * (white - lp);
      // Add subtle early reflections in first 40ms
      const early = i < sampleRate * 0.04 && i % 431 === 0 ? 0.45 * (ch === 0 ? 1 : -1) : 0;
      data[i] = (lp * env + early) * 0.65;
    }
  }
  return impulse;
}

/**
 * Encodes an AudioBuffer (or stereo Float32 arrays) to a standard PCM WAV Blob.
 */
export function encodeWavFromAudioBuffer(buffer: AudioBuffer, bitDepth: 16 | 24 = 16): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      if (bitDepth === 16) {
        const s = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        view.setInt16(offset, s, true);
        offset += 2;
      } else {
        const s = Math.round(sample < 0 ? sample * 0x800000 : sample * 0x7fffff);
        view.setUint8(offset, s & 0xff);
        view.setUint8(offset + 1, (s >> 8) & 0xff);
        view.setUint8(offset + 2, (s >> 16) & 0xff);
        offset += 3;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function encodeWavFromStereoChunks(
  leftChunks: Float32Array[],
  rightChunks: Float32Array[],
  sampleRate: number,
  bitDepth: 16 | 24 = 16
): Blob {
  const totalFrames = leftChunks.reduce((acc, c) => acc + c.length, 0);
  const offline = new OfflineAudioContext(2, Math.max(1, totalFrames), sampleRate);
  const buffer = offline.createBuffer(2, Math.max(1, totalFrames), sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  let pos = 0;
  for (let i = 0; i < leftChunks.length; i++) {
    left.set(leftChunks[i], pos);
    right.set(rightChunks[i] || leftChunks[i], pos);
    pos += leftChunks[i].length;
  }

  return encodeWavFromAudioBuffer(buffer, bitDepth);
}

/**
 * Renders the current project (either sequencer loop or sustained/one-shot tone)
 * completely offline with full synthesizer DSP, VST rack, and 3D spatialization.
 */
export async function renderProjectToWav(options: {
  synth: SynthParams;
  ampEnv: EnvelopeParams;
  filterEnv: EnvelopeParams;
  spatial: SpatialParams;
  vstRack: VstPlugin[];
  steps: SequencerStep[];
  bpm: number;
  swing: number;
  bars: number;
  exportSource: 'loop' | 'tone';
  toneDurationSec?: number;
  bitDepth?: 16 | 24;
  customIrBuffer?: AudioBuffer | null;
}): Promise<Blob> {
  const {
    synth,
    ampEnv,
    filterEnv,
    spatial,
    vstRack,
    steps,
    bpm,
    swing,
    bars,
    exportSource,
    toneDurationSec = 4,
    bitDepth = 16,
    customIrBuffer,
  } = options;

  const sampleRate = 44100;
  const stepDuration = 60 / bpm / 4; // 16th note
  const loopDuration = stepDuration * 16 * bars;
  const tailSec = Math.min(3.0, Math.max(0.6, ampEnv.release + 0.5));
  const totalSec = (exportSource === 'loop' ? loopDuration : toneDurationSec) + tailSec;

  const ctx = new OfflineAudioContext(2, Math.ceil(totalSec * sampleRate), sampleRate);

  // Master bus chain matching AudioEngine
  const preBus = ctx.createGain();
  preBus.gain.value = 0.85;

  // 1. EQ
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = 'lowshelf';
  eqLow.frequency.value = 80;
  eqLow.gain.value = getPluginParam(vstRack, 'vst-eq', 'lowGain', 0);

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = 'peaking';
  eqMid.frequency.value = 420;
  eqMid.Q.value = 1.1;
  eqMid.gain.value = getPluginParam(vstRack, 'vst-eq', 'midGain', 0);

  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = 'highshelf';
  eqHigh.frequency.value = 4200;
  eqHigh.gain.value = getPluginParam(vstRack, 'vst-eq', 'highGain', 0);

  // 2. Tube Saturator + Compressor
  const shaper = ctx.createWaveShaper();
  shaper.curve = createSaturationCurve(getPluginParam(vstRack, 'vst-tube', 'drive', 0));
  shaper.oversample = '2x';

  const comp = ctx.createDynamicsCompressor();
  const tubeEnabled = vstRack.find((p) => p.id === 'vst-tube')?.enabled ?? false;
  comp.threshold.value = tubeEnabled ? getPluginParam(vstRack, 'vst-tube', 'threshold', -16) : 0;
  comp.ratio.value = tubeEnabled ? getPluginParam(vstRack, 'vst-tube', 'ratio', 4) : 1;
  comp.attack.value = 0.008;
  comp.release.value = 0.16;

  // 3. Chassis Resonance
  const chassisFilter = ctx.createBiquadFilter();
  chassisFilter.type = 'peaking';
  const chassisEnabled = vstRack.find((p) => p.id === 'vst-chassis')?.enabled ?? false;
  chassisFilter.frequency.value = chassisEnabled
    ? getPluginParam(vstRack, 'vst-chassis', 'bodyFreq', synth.chassisResonanceFreq)
    : synth.chassisResonanceFreq;
  chassisFilter.Q.value = chassisEnabled ? getPluginParam(vstRack, 'vst-chassis', 'bodyQ', 3.2) : 1;
  chassisFilter.gain.value = chassisEnabled
    ? getPluginParam(vstRack, 'vst-chassis', 'bodyBoost', 4) * (0.4 + synth.chassisResonanceGain * 0.8)
    : synth.chassisResonanceGain * 4;

  // 4. Spatial Panner
  const panner = ctx.createPanner();
  panner.panningModel = spatial.hrtfEnabled ? 'HRTF' : 'equalpower';
  panner.distanceModel = 'inverse';
  panner.refDistance = 1.2;
  panner.maxDistance = 20;
  panner.rolloffFactor = 0.7;

  if (spatial.autoOrbit) {
    // Automate spatial orbit during offline render
    const stepsOrbit = Math.ceil(totalSec * 20);
    for (let i = 0; i <= stepsOrbit; i++) {
      const t = (i / stepsOrbit) * totalSec;
      const angle = t * spatial.orbitSpeed * Math.PI * 2;
      panner.positionX.setValueAtTime(Math.cos(angle) * spatial.orbitRadius, t);
      panner.positionY.setValueAtTime(spatial.y, t);
      panner.positionZ.setValueAtTime(Math.sin(angle) * spatial.orbitRadius, t);
    }
  } else {
    panner.positionX.setValueAtTime(spatial.x, 0);
    panner.positionY.setValueAtTime(spatial.y, 0);
    panner.positionZ.setValueAtTime(spatial.z, 0);
  }

  // 5. Delay + Reverb parallel wet sends
  const dryGain = ctx.createGain();
  dryGain.gain.value = 1;

  const delayNode = ctx.createDelay(1.5);
  const delayFb = ctx.createGain();
  const delayWet = ctx.createGain();
  const delayEnabled = vstRack.find((p) => p.id === 'vst-delay')?.enabled ?? false;
  delayNode.delayTime.value = getPluginParam(vstRack, 'vst-delay', 'time', 0.28);
  delayFb.gain.value = delayEnabled ? getPluginParam(vstRack, 'vst-delay', 'feedback', 0.35) : 0;
  delayWet.gain.value = delayEnabled ? getPluginParam(vstRack, 'vst-delay', 'mix', 0.24) : 0;

  const convolver = ctx.createConvolver();
  const revEnabled = vstRack.find((p) => p.id === 'vst-reverb')?.enabled ?? false;
  const revMix = revEnabled ? getPluginParam(vstRack, 'vst-reverb', 'mix', 0.2) : 0;
  const revDecay = getPluginParam(vstRack, 'vst-reverb', 'decay', 1.8);
  const revDamp = getPluginParam(vstRack, 'vst-reverb', 'damp', 3200);
  if (revEnabled && revMix > 0.005) {
    convolver.buffer =
      customIrBuffer && customIrBuffer.sampleRate === sampleRate
        ? customIrBuffer
        : createProceduralImpulse(ctx, revDecay, revDamp);
  }
  const revWet = ctx.createGain();
  revWet.gain.value = revMix;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;

  preBus.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);
  eqHigh.connect(shaper);
  shaper.connect(comp);
  comp.connect(chassisFilter);
  chassisFilter.connect(panner);

  panner.connect(dryGain);
  dryGain.connect(limiter);

  panner.connect(delayNode);
  delayNode.connect(delayFb);
  delayFb.connect(delayNode);
  delayNode.connect(delayWet);
  delayWet.connect(limiter);

  if (revEnabled && revMix > 0.005) {
    panner.connect(convolver);
    convolver.connect(revWet);
    revWet.connect(limiter);
  }

  limiter.connect(ctx.destination);

  // Helper to schedule one note in offline context
  const scheduleOfflineNote = (freq: number, startSec: number, gateSec: number, velocity: number) => {
    const osc1 = ctx.createOscillator();
    osc1.type = synth.osc1Wave;
    osc1.frequency.setValueAtTime(freq, startSec);

    const osc2 = ctx.createOscillator();
    osc2.type = synth.osc2Wave;
    osc2.frequency.setValueAtTime(freq * Math.pow(2, synth.osc2Semitone / 12), startSec);
    osc2.detune.setValueAtTime(synth.osc2Detune, startSec);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = synth.osc2Mix;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(freq * Math.pow(2, synth.subOctave), startSec);
    const subGain = ctx.createGain();
    subGain.gain.value = synth.subLevel;

    // FM
    const fmOsc = ctx.createOscillator();
    fmOsc.type = 'sine';
    fmOsc.frequency.setValueAtTime(freq * synth.fmRatio, startSec);
    const fmGain = ctx.createGain();
    fmGain.gain.value = synth.fmAmount * freq * 2.2;
    fmOsc.connect(fmGain);
    fmGain.connect(osc1.frequency);

    const filter = ctx.createBiquadFilter();
    filter.type = synth.filterType;
    filter.Q.value = synth.filterResonance;

    const dampedCutoff = Math.max(35, synth.filterCutoff * (1 - synth.damping * 0.72));
    const peakCutoff = Math.min(18000, Math.max(40, dampedCutoff + synth.filterEnvAmount * velocity));
    const sustainCutoff = Math.min(
      18000,
      Math.max(40, dampedCutoff + synth.filterEnvAmount * filterEnv.sustain * velocity)
    );

    const fA = Math.max(0.003, filterEnv.attack * (1.35 - synth.responsiveness * 0.7));
    const fH = filterEnv.hold;
    const fD = Math.max(0.01, filterEnv.decay * (1.2 - synth.damping * 0.55));
    const fR = Math.max(0.015, filterEnv.release * (1.25 - synth.damping * 0.6));

    filter.frequency.setValueAtTime(dampedCutoff, startSec);
    filter.frequency.linearRampToValueAtTime(peakCutoff, startSec + fA);
    filter.frequency.setValueAtTime(peakCutoff, startSec + fA + fH);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, sustainCutoff), startSec + fA + fH + fD);

    const amp = ctx.createGain();
    const peakAmp = Math.min(1.2, synth.amplitude * velocity * 0.52);
    const aA = Math.max(0.003, ampEnv.attack * (1.35 - synth.responsiveness * 0.7));
    const aH = ampEnv.hold;
    const aD = Math.max(0.01, ampEnv.decay * (1.2 - synth.damping * 0.55));
    const aR = Math.max(0.015, ampEnv.release * (1.25 - synth.damping * 0.6));

    amp.gain.setValueAtTime(0.0001, startSec);
    amp.gain.linearRampToValueAtTime(peakAmp, startSec + aA);
    amp.gain.setValueAtTime(peakAmp, startSec + aA + aH);
    amp.gain.linearRampToValueAtTime(Math.max(0.0001, peakAmp * ampEnv.sustain), startSec + aA + aH + aD);

    const releaseStart = startSec + gateSec;
    amp.gain.setValueAtTime(Math.max(0.0001, peakAmp * ampEnv.sustain), releaseStart);
    amp.gain.exponentialRampToValueAtTime(0.0001, releaseStart + aR);
    filter.frequency.setValueAtTime(Math.max(30, sustainCutoff), releaseStart);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, dampedCutoff), releaseStart + fR);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    subOsc.connect(subGain);
    subGain.connect(filter);
    filter.connect(amp);
    amp.connect(preBus);

    const stopAt = releaseStart + aR + 0.05;
    osc1.start(startSec);
    osc2.start(startSec);
    subOsc.start(startSec);
    fmOsc.start(startSec);

    osc1.stop(stopAt);
    osc2.stop(stopAt);
    subOsc.stop(stopAt);
    fmOsc.stop(stopAt);
  };

  if (exportSource === 'loop') {
    for (let bar = 0; bar < bars; bar++) {
      for (let i = 0; i < 16; i++) {
        const step = steps[i];
        if (!step || !step.active) continue;
        const swingOffset = i % 2 === 1 ? stepDuration * swing * 0.5 : 0;
        const t = (bar * 16 + i) * stepDuration + swingOffset;
        const freq = midiToFreq(step.noteMidi);
        const vel = step.accent ? Math.min(1, step.velocity * 1.18) : step.velocity;
        scheduleOfflineNote(freq, t, stepDuration * step.gate * 1.4, vel);
      }
    }
  } else {
    scheduleOfflineNote(synth.baseFrequency, 0.02, Math.max(0.2, toneDurationSec - 0.1), 0.95);
  }

  const rendered = await ctx.startRendering();
  return encodeWavFromAudioBuffer(rendered, bitDepth);
}

/**
 * Pure TypeScript Standard MIDI File (SMF Format 0) binary encoder.
 */
function encodeVLQ(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes: number[] = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

export function encodeMidiFile(options: {
  steps: SequencerStep[];
  bpm: number;
  swing: number;
  bars: number;
  trackName?: string;
  recordedEvents?: RecordedMidiEvent[];
}): Blob {
  const { steps, bpm, swing, bars, trackName = 'Rezonans Studio Bas', recordedEvents } = options;
  const ppq = 480; // Ticks per quarter note
  const ticksPer16th = ppq / 4; // 120 ticks

  interface RawMidiEvent {
    tick: number;
    bytes: number[];
  }

  const events: RawMidiEvent[] = [];

  // Track Name Meta Event (0xFF 0x03)
  const nameBytes = Array.from(new TextEncoder().encode(trackName));
  events.push({ tick: 0, bytes: [0xff, 0x03, nameBytes.length, ...nameBytes] });

  // Tempo Meta Event (0xFF 0x51 0x03 tt tt tt)
  const microsPerBeat = Math.round(60000000 / Math.max(30, bpm));
  events.push({
    tick: 0,
    bytes: [
      0xff,
      0x51,
      0x03,
      (microsPerBeat >> 16) & 0xff,
      (microsPerBeat >> 8) & 0xff,
      microsPerBeat & 0xff,
    ],
  });

  // Program Change: Synth Bass 1 (Program 38)
  events.push({ tick: 0, bytes: [0xc0, 38] });

  if (recordedEvents && recordedEvents.length > 0) {
    const ticksPerSec = (ppq * bpm) / 60;
    for (const ev of recordedEvents) {
      const startTick = Math.max(0, Math.round(ev.startSec * ticksPerSec));
      const endTick = Math.max(startTick + 12, Math.round((ev.startSec + ev.durationSec) * ticksPerSec));
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity * 127)));
      const note = Math.max(0, Math.min(127, Math.round(ev.midi)));
      events.push({ tick: startTick, bytes: [0x90, note, vel] });
      events.push({ tick: endTick, bytes: [0x80, note, 0] });
    }
  } else {
    for (let bar = 0; bar < bars; bar++) {
      for (let i = 0; i < 16; i++) {
        const step = steps[i];
        if (!step || !step.active) continue;
        const swingTicks = i % 2 === 1 ? Math.round(ticksPer16th * swing * 0.5) : 0;
        const startTick = (bar * 16 + i) * ticksPer16th + swingTicks;
        const gateTicks = Math.max(24, Math.round(ticksPer16th * step.gate * 1.25));
        const vel = Math.max(
          1,
          Math.min(127, Math.round((step.accent ? step.velocity * 1.15 : step.velocity) * 115))
        );
        const note = Math.max(0, Math.min(127, step.noteMidi));
        events.push({ tick: startTick, bytes: [0x90, note, vel] });
        events.push({ tick: startTick + gateTicks, bytes: [0x80, note, 0] });
      }
    }
  }

  // Sort by tick, Note Off before Note On at identical ticks
  events.sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    return a.bytes[0] - b.bytes[0];
  });

  const trackData: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    trackData.push(...encodeVLQ(delta), ...ev.bytes);
  }
  // End of Track meta event
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  // Header Chunk (MThd) + Track Chunk (MTrk)
  const totalSize = 14 + 8 + trackData.length;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  // MThd
  output.set([0x4d, 0x54, 0x68, 0x64], 0);
  view.setUint32(4, 6, false); // chunk length
  view.setUint16(8, 0, false); // format 0
  view.setUint16(10, 1, false); // 1 track
  view.setUint16(12, ppq, false); // ticks per quarter

  // MTrk
  output.set([0x4d, 0x54, 0x72, 0x6b], 14);
  view.setUint32(18, trackData.length, false);
  output.set(trackData, 22);

  return new Blob([output], { type: 'audio/midi' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
