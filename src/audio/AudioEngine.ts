import {
  AudioTelemetry,
  EnvelopeParams,
  SpatialParams,
  SynthParams,
  VstPlugin,
} from '../types/synth';
import {
  createProceduralImpulse,
  createSaturationCurve,
  encodeWavFromStereoChunks,
} from './exporters';

interface ActiveVoice {
  id: string;
  freq: number;
  osc1: OscillatorNode;
  osc2: OscillatorNode;
  subOsc: OscillatorNode;
  fmOsc: OscillatorNode;
  noiseSource: AudioBufferSourceNode | null;
  filter: BiquadFilterNode;
  amp: GainNode;
  startedAt: number;
  released: boolean;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private preBus!: GainNode;
  private eqLow!: BiquadFilterNode;
  private eqMid!: BiquadFilterNode;
  private eqHigh!: BiquadFilterNode;
  private shaper!: WaveShaperNode;
  private compressor!: DynamicsCompressorNode;
  private chassisFilter!: BiquadFilterNode;
  private chorusDelay!: DelayNode;
  private chorusLfo!: OscillatorNode;
  private chorusLfoGain!: GainNode;
  private chorusWet!: GainNode;
  private delayNode!: DelayNode;
  private delayFeedback!: GainNode;
  private delayWet!: GainNode;
  private convolver!: ConvolverNode;
  private reverbWet!: GainNode;
  private panner!: PannerNode;
  private masterGain!: GainNode;
  private limiter!: DynamicsCompressorNode;
  private analyser!: AnalyserNode;
  private noiseBuffer: AudioBuffer | null = null;
  private customIrBuffer: AudioBuffer | null = null;
  private lastReverbKey = '';

  private synth: SynthParams;
  private ampEnv: EnvelopeParams;
  private filterEnv: EnvelopeParams;
  private spatial: SpatialParams;
  private vstRack: VstPlugin[];

  private voices = new Map<string, ActiveVoice>();
  private droneVoice: ActiveVoice | null = null;

  private timeDomainBuf = new Float32Array(2048);
  private freqBuf = new Uint8Array(1024);
  private activeFreqHz = 55;
  private lastTriggerTime = 0;

  // Live WAV recording via ScriptProcessorNode fallback (guaranteed lossless WAV)
  private isRecording = false;
  private recorderNode: ScriptProcessorNode | null = null;
  private recLeft: Float32Array[] = [];
  private recRight: Float32Array[] = [];

  constructor(
    synth: SynthParams,
    ampEnv: EnvelopeParams,
    filterEnv: EnvelopeParams,
    spatial: SpatialParams,
    vstRack: VstPlugin[]
  ) {
    this.synth = { ...synth };
    this.ampEnv = { ...ampEnv };
    this.filterEnv = { ...filterEnv };
    this.spatial = { ...spatial };
    this.vstRack = vstRack.map((p) => ({ ...p, params: p.params.map((pr) => ({ ...pr })) }));
    this.activeFreqHz = synth.baseFrequency;
  }

  public async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.setupGraph(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  private setupGraph(ctx: AudioContext): void {
    // Shared white noise buffer
    const nLen = ctx.sampleRate * 2;
    const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
    const nData = nBuf.getChannelData(0);
    for (let i = 0; i < nLen; i++) {
      nData[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = nBuf;

    this.preBus = ctx.createGain();
    this.preBus.gain.value = 0.85;

    // 1. 3-Band EQ
    this.eqLow = ctx.createBiquadFilter();
    this.eqLow.type = 'lowshelf';
    this.eqLow.frequency.value = 80;

    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = 'peaking';
    this.eqMid.frequency.value = 420;
    this.eqMid.Q.value = 1.1;

    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = 'highshelf';
    this.eqHigh.frequency.value = 4200;

    // 2. Tube Saturation + Compressor
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.attack.value = 0.008;
    this.compressor.release.value = 0.16;

    // 3. Chassis Resonance
    this.chassisFilter = ctx.createBiquadFilter();
    this.chassisFilter.type = 'peaking';

    // 4. Spatial 3D Panner (HRTF)
    this.panner = ctx.createPanner();
    this.panner.panningModel = this.spatial.hrtfEnabled ? 'HRTF' : 'equalpower';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = 1.2;
    this.panner.maxDistance = 20;
    this.panner.rolloffFactor = 0.7;

    // Listener orientation (centered)
    if (ctx.listener.positionX) {
      ctx.listener.positionX.value = 0;
      ctx.listener.positionY.value = 0;
      ctx.listener.positionZ.value = 0;
    }

    // 5. Chorus Send
    this.chorusDelay = ctx.createDelay(0.1);
    this.chorusDelay.delayTime.value = 0.022;
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfo.frequency.value = 0.9;
    this.chorusLfoGain = ctx.createGain();
    this.chorusLfoGain.gain.value = 0.004;
    this.chorusWet = ctx.createGain();
    this.chorusWet.gain.value = 0;
    this.chorusLfo.connect(this.chorusLfoGain);
    this.chorusLfoGain.connect(this.chorusDelay.delayTime);
    this.chorusLfo.start();

    // 6. Tape Delay Send
    this.delayNode = ctx.createDelay(1.5);
    this.delayNode.delayTime.value = 0.28;
    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = 0.35;
    this.delayWet = ctx.createGain();
    this.delayWet.gain.value = 0;

    // 7. Convolver Reverb Send
    this.convolver = ctx.createConvolver();
    this.reverbWet = ctx.createGain();
    this.reverbWet.gain.value = 0;

    // Master Limiter + Analyser
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.92;

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1.5;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.09;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.72;
    this.timeDomainBuf = new Float32Array(this.analyser.fftSize);
    this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);

    // Wire serial bus
    this.preBus.connect(this.eqLow);
    this.eqLow.connect(this.eqMid);
    this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.shaper);
    this.shaper.connect(this.compressor);
    this.compressor.connect(this.chassisFilter);
    this.chassisFilter.connect(this.panner);

    // Dry + Parallel FX
    this.panner.connect(this.masterGain);

    this.panner.connect(this.chorusDelay);
    this.chorusDelay.connect(this.chorusWet);
    this.chorusWet.connect(this.masterGain);

    this.panner.connect(this.delayNode);
    this.delayNode.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    this.delayNode.connect(this.delayWet);
    this.delayWet.connect(this.masterGain);

    this.panner.connect(this.convolver);
    this.convolver.connect(this.reverbWet);
    this.reverbWet.connect(this.masterGain);

    this.masterGain.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.applyVstRack();
    this.applySpatial(this.spatial);
  }

  private getPluginVal(id: string, key: string, fallback: number): number {
    const p = this.vstRack.find((pl) => pl.id === id);
    if (!p || !p.enabled) return fallback;
    const found = p.params.find((pr) => pr.key === key);
    return found ? found.value : fallback;
  }

  public updateSynth(next: SynthParams): void {
    this.synth = { ...next };
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    // Responsiveness controls analyser smoothing (higher responsiveness = faster reaction)
    this.analyser.smoothingTimeConstant = Math.max(0.1, Math.min(0.92, 0.94 - next.responsiveness * 0.78));

    // Update live drone or sustained voices smoothly
    const allVoices: ActiveVoice[] = [];
    if (this.droneVoice) allVoices.push(this.droneVoice);
    this.voices.forEach((v) => allVoices.push(v));

    for (const v of allVoices) {
      if (v.released) continue;
      v.osc1.type = next.osc1Wave;
      v.osc2.type = next.osc2Wave;
      v.osc2.detune.setTargetAtTime(next.osc2Detune, now, 0.02);
      v.filter.type = next.filterType;
      v.filter.Q.setTargetAtTime(next.filterResonance, now, 0.02);

      if (v === this.droneVoice) {
        const targetFreq = next.baseFrequency;
        this.activeFreqHz = targetFreq;
        const tc = Math.max(0.01, next.glide);
        v.osc1.frequency.setTargetAtTime(targetFreq, now, tc);
        v.osc2.frequency.setTargetAtTime(targetFreq * Math.pow(2, next.osc2Semitone / 12), now, tc);
        v.subOsc.frequency.setTargetAtTime(targetFreq * Math.pow(2, next.subOctave), now, tc);
        v.fmOsc.frequency.setTargetAtTime(targetFreq * next.fmRatio, now, tc);
        const dampedCut = Math.max(35, next.filterCutoff * (1 - next.damping * 0.72));
        v.filter.frequency.setTargetAtTime(dampedCut, now, 0.03);
        v.amp.gain.setTargetAtTime(Math.min(0.85, next.amplitude * 0.45), now, 0.03);
      }
    }

    this.applyVstRack();
  }

  public updateEnvelopes(ampEnv: EnvelopeParams, filterEnv: EnvelopeParams): void {
    this.ampEnv = { ...ampEnv };
    this.filterEnv = { ...filterEnv };
  }

  public updateVstRack(rack: VstPlugin[]): void {
    this.vstRack = rack.map((p) => ({ ...p, params: p.params.map((pr) => ({ ...pr })) }));
    if (this.ctx) {
      this.applyVstRack();
    }
  }

  public async loadCustomImpulseResponse(arrayBuffer: ArrayBuffer): Promise<boolean> {
    const ctx = await this.ensureContext();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      this.customIrBuffer = decoded;
      this.convolver.buffer = decoded;
      this.lastReverbKey = 'custom-ir';
      return true;
    } catch {
      return false;
    }
  }

  public getCustomIrBuffer(): AudioBuffer | null {
    return this.customIrBuffer;
  }

  private applyVstRack(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    // EQ
    const eqEnabled = this.vstRack.find((p) => p.id === 'vst-eq')?.enabled ?? false;
    this.eqLow.gain.setTargetAtTime(eqEnabled ? this.getPluginVal('vst-eq', 'lowGain', 0) : 0, now, 0.02);
    this.eqMid.gain.setTargetAtTime(eqEnabled ? this.getPluginVal('vst-eq', 'midGain', 0) : 0, now, 0.02);
    this.eqHigh.gain.setTargetAtTime(eqEnabled ? this.getPluginVal('vst-eq', 'highGain', 0) : 0, now, 0.02);

    // Tube + Comp
    const tubeEnabled = this.vstRack.find((p) => p.id === 'vst-tube')?.enabled ?? false;
    const drive = tubeEnabled ? this.getPluginVal('vst-tube', 'drive', 0) : 0;
    this.shaper.curve = createSaturationCurve(drive);
    this.compressor.threshold.setTargetAtTime(
      tubeEnabled ? this.getPluginVal('vst-tube', 'threshold', -16) : 0,
      now,
      0.02
    );
    this.compressor.ratio.setTargetAtTime(
      tubeEnabled ? this.getPluginVal('vst-tube', 'ratio', 4) : 1,
      now,
      0.02
    );

    // Chassis Resonance
    const chEnabled = this.vstRack.find((p) => p.id === 'vst-chassis')?.enabled ?? false;
    const chFreq = chEnabled
      ? this.getPluginVal('vst-chassis', 'bodyFreq', this.synth.chassisResonanceFreq)
      : this.synth.chassisResonanceFreq;
    const chQ = chEnabled ? this.getPluginVal('vst-chassis', 'bodyQ', 3.4) : 1.0;
    const chBoost = chEnabled
      ? this.getPluginVal('vst-chassis', 'bodyBoost', 5) * (0.45 + this.synth.chassisResonanceGain * 0.75)
      : this.synth.chassisResonanceGain * 3.5;

    this.chassisFilter.frequency.setTargetAtTime(chFreq, now, 0.03);
    this.chassisFilter.Q.setTargetAtTime(chQ, now, 0.03);
    this.chassisFilter.gain.setTargetAtTime(chBoost, now, 0.03);

    // Chorus
    const chorusEnabled = this.vstRack.find((p) => p.id === 'vst-chorus')?.enabled ?? false;
    this.chorusLfo.frequency.setTargetAtTime(
      this.getPluginVal('vst-chorus', 'rate', 0.9),
      now,
      0.03
    );
    this.chorusLfoGain.gain.setTargetAtTime(
      chorusEnabled ? this.getPluginVal('vst-chorus', 'depth', 0.45) * 0.01 : 0,
      now,
      0.03
    );
    this.chorusWet.gain.setTargetAtTime(
      chorusEnabled ? this.getPluginVal('vst-chorus', 'mix', 0.35) : 0,
      now,
      0.03
    );

    // Delay
    const delayEnabled = this.vstRack.find((p) => p.id === 'vst-delay')?.enabled ?? false;
    this.delayNode.delayTime.setTargetAtTime(
      this.getPluginVal('vst-delay', 'time', 0.28),
      now,
      0.04
    );
    this.delayFeedback.gain.setTargetAtTime(
      delayEnabled ? this.getPluginVal('vst-delay', 'feedback', 0.36) : 0,
      now,
      0.03
    );
    this.delayWet.gain.setTargetAtTime(
      delayEnabled ? this.getPluginVal('vst-delay', 'mix', 0.24) : 0,
      now,
      0.03
    );

    // Reverb
    const revEnabled = this.vstRack.find((p) => p.id === 'vst-reverb')?.enabled ?? false;
    const revDecay = this.getPluginVal('vst-reverb', 'decay', 1.8);
    const revDamp = this.getPluginVal('vst-reverb', 'damp', 3200);
    const revMix = revEnabled ? this.getPluginVal('vst-reverb', 'mix', 0.22) : 0;
    this.reverbWet.gain.setTargetAtTime(revMix, now, 0.04);

    if (revEnabled && !this.customIrBuffer) {
      const key = `${revDecay.toFixed(1)}-${Math.round(revDamp / 100)}`;
      if (key !== this.lastReverbKey) {
        this.lastReverbKey = key;
        this.convolver.buffer = createProceduralImpulse(this.ctx, revDecay, revDamp);
      }
    }
  }

  public applySpatial(spatial: SpatialParams): void {
    this.spatial = { ...spatial };
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.panner.panningModel = spatial.hrtfEnabled ? 'HRTF' : 'equalpower';
    this.panner.positionX.setTargetAtTime(spatial.x, now, 0.025);
    this.panner.positionY.setTargetAtTime(spatial.y, now, 0.025);
    this.panner.positionZ.setTargetAtTime(spatial.z, now, 0.025);
  }

  public setSpatialCoordsImmediate(x: number, y: number, z: number): void {
    this.spatial.x = x;
    this.spatial.y = y;
    this.spatial.z = z;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.panner.positionX.setTargetAtTime(x, now, 0.02);
    this.panner.positionY.setTargetAtTime(y, now, 0.02);
    this.panner.positionZ.setTargetAtTime(z, now, 0.02);
  }

  private buildVoice(
    ctx: AudioContext,
    id: string,
    freq: number,
    velocity: number,
    isDrone: boolean
  ): ActiveVoice {
    const now = ctx.currentTime;
    const s = this.synth;

    const osc1 = ctx.createOscillator();
    osc1.type = s.osc1Wave;
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    osc2.type = s.osc2Wave;
    osc2.frequency.setValueAtTime(freq * Math.pow(2, s.osc2Semitone / 12), now);
    osc2.detune.setValueAtTime(s.osc2Detune, now);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = s.osc2Mix;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(freq * Math.pow(2, s.subOctave), now);
    const subGain = ctx.createGain();
    subGain.gain.value = s.subLevel;

    const fmOsc = ctx.createOscillator();
    fmOsc.type = 'sine';
    fmOsc.frequency.setValueAtTime(freq * s.fmRatio, now);
    const fmGain = ctx.createGain();
    fmGain.gain.value = s.fmAmount * freq * 2.2;
    fmOsc.connect(fmGain);
    fmGain.connect(osc1.frequency);

    let noiseSource: AudioBufferSourceNode | null = null;
    if (s.noiseLevel > 0.005 && this.noiseBuffer) {
      noiseSource = ctx.createBufferSource();
      noiseSource.buffer = this.noiseBuffer;
      noiseSource.loop = true;
      const nGain = ctx.createGain();
      nGain.gain.value = s.noiseLevel * 0.35;
      noiseSource.connect(nGain);
      nGain.connect(this.preBus); // subtle transient air
    }

    const filter = ctx.createBiquadFilter();
    filter.type = s.filterType;
    filter.Q.value = s.filterResonance;

    const dampedCutoff = Math.max(35, s.filterCutoff * (1 - s.damping * 0.72));
    const amp = ctx.createGain();

    if (isDrone) {
      filter.frequency.setValueAtTime(dampedCutoff, now);
      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.linearRampToValueAtTime(Math.min(0.85, s.amplitude * 0.45), now + Math.max(0.04, this.ampEnv.attack));
    } else {
      const peakCutoff = Math.min(18000, Math.max(40, dampedCutoff + s.filterEnvAmount * velocity));
      const sustainCutoff = Math.min(
        18000,
        Math.max(40, dampedCutoff + s.filterEnvAmount * this.filterEnv.sustain * velocity)
      );
      const fA = Math.max(0.003, this.filterEnv.attack * (1.35 - s.responsiveness * 0.7));
      const fH = this.filterEnv.hold;
      const fD = Math.max(0.01, this.filterEnv.decay * (1.2 - s.damping * 0.55));

      filter.frequency.setValueAtTime(dampedCutoff, now);
      filter.frequency.linearRampToValueAtTime(peakCutoff, now + fA);
      filter.frequency.setValueAtTime(peakCutoff, now + fA + fH);
      filter.frequency.exponentialRampToValueAtTime(Math.max(30, sustainCutoff), now + fA + fH + fD);

      const peakAmp = Math.min(1.15, s.amplitude * velocity * 0.5);
      const aA = Math.max(0.003, this.ampEnv.attack * (1.35 - s.responsiveness * 0.7));
      const aH = this.ampEnv.hold;
      const aD = Math.max(0.01, this.ampEnv.decay * (1.2 - s.damping * 0.55));

      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.linearRampToValueAtTime(peakAmp, now + aA);
      amp.gain.setValueAtTime(peakAmp, now + aA + aH);
      amp.gain.linearRampToValueAtTime(Math.max(0.0001, peakAmp * this.ampEnv.sustain), now + aA + aH + aD);
    }

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    subOsc.connect(subGain);
    subGain.connect(filter);
    filter.connect(amp);
    amp.connect(this.preBus);

    osc1.start(now);
    osc2.start(now);
    subOsc.start(now);
    fmOsc.start(now);
    if (noiseSource) noiseSource.start(now);

    this.activeFreqHz = freq;
    this.lastTriggerTime = performance.now();

    // Subtle physical haptic vibration on supported mobile/tablet hardware for low bass transients
    if (
      s.hapticFeedback &&
      freq < 130 &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      try {
        navigator.vibrate(Math.min(30, Math.round(10 + s.chassisResonanceGain * 18)));
      } catch {
        // Ignore unsupported vibration errors
      }
    }

    return {
      id,
      freq,
      osc1,
      osc2,
      subOsc,
      fmOsc,
      noiseSource,
      filter,
      amp,
      startedAt: now,
      released: false,
    };
  }

  public async noteOn(id: string, freq: number, velocity = 0.9): Promise<void> {
    const ctx = await this.ensureContext();
    if (this.voices.has(id)) {
      this.noteOff(id);
    }
    // Cap polyphony to 8 voices
    if (this.voices.size >= 8) {
      const oldestKey = this.voices.keys().next().value;
      if (oldestKey) this.noteOff(oldestKey);
    }
    const voice = this.buildVoice(ctx, id, freq, velocity, false);
    this.voices.set(id, voice);
  }

  public noteOff(id: string): void {
    const voice = this.voices.get(id);
    if (!voice || !this.ctx || voice.released) return;
    voice.released = true;
    this.voices.delete(id);

    const now = this.ctx.currentTime;
    const rel = Math.max(0.02, this.ampEnv.release * (1.25 - this.synth.damping * 0.6));
    const fRel = Math.max(0.02, this.filterEnv.release * (1.25 - this.synth.damping * 0.6));
    const dampedCutoff = Math.max(35, this.synth.filterCutoff * (1 - this.synth.damping * 0.72));

    voice.amp.gain.cancelScheduledValues(now);
    voice.amp.gain.setValueAtTime(Math.max(0.0001, voice.amp.gain.value), now);
    voice.amp.gain.exponentialRampToValueAtTime(0.0001, now + rel);

    voice.filter.frequency.cancelScheduledValues(now);
    voice.filter.frequency.setValueAtTime(Math.max(30, voice.filter.frequency.value), now);
    voice.filter.frequency.exponentialRampToValueAtTime(dampedCutoff, now + fRel);

    const stopTime = now + rel + 0.06;
    try {
      voice.osc1.stop(stopTime);
      voice.osc2.stop(stopTime);
      voice.subOsc.stop(stopTime);
      voice.fmOsc.stop(stopTime);
      if (voice.noiseSource) voice.noiseSource.stop(stopTime);
    } catch {
      // Already stopped
    }
  }

  public async triggerOneShot(freq: number, gateSec = 0.25, velocity = 0.9): Promise<void> {
    const id = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await this.noteOn(id, freq, velocity);
    window.setTimeout(() => this.noteOff(id), Math.max(25, gateSec * 1000));
  }

  /**
   * Physical synthesis of striking a massive taut drum membrane:
   * - Rapid fundamental pitch envelope (stretched-skin transient drop)
   * - Circular Bessel drumhead overtones (1.59x and 2.14x ratios)
   * - Felt mallet / palm impact transient through resonant body filter
   */
  public async triggerMembraneStrike(options: {
    freq: number;
    velocity?: number;
    decaySec?: number;
    punch?: number; // 0..1 pitch drop & attack energy
    edgeRatio?: number; // 0 (center deep thump) .. 1 (rim crisp overtones)
  }): Promise<void> {
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;
    const {
      freq,
      velocity = 0.95,
      decaySec = 0.72,
      punch = 0.72,
      edgeRatio = 0.15,
    } = options;

    const s = this.synth;
    const effDecay = Math.max(0.14, decaySec * (1.28 - s.damping * 0.72));
    const peakGain = Math.min(1.25, s.amplitude * velocity * 0.78);

    // 1. Primary massive membrane body oscillator (sine + subtle triangle warmth)
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = 'sine';
    const startFreq = Math.min(480, freq * (1.6 + punch * 2.5));
    const pitchDropTime = Math.max(0.028, 0.085 - s.responsiveness * 0.042);
    bodyOsc.frequency.setValueAtTime(startFreq, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(20, freq), now + pitchDropTime);
    // Subtle downward sag as huge membrane relaxes
    bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(18, freq * 0.92), now + effDecay);

    const bodyAmp = ctx.createGain();
    bodyAmp.gain.setValueAtTime(0.0001, now);
    bodyAmp.gain.linearRampToValueAtTime(peakGain, now + 0.003);
    bodyAmp.gain.exponentialRampToValueAtTime(0.0001, now + effDecay);

    // 2. Bessel circular membrane overtone 1 (1.593 * f) & overtone 2 (2.136 * f)
    const mode1Osc = ctx.createOscillator();
    mode1Osc.type = 'triangle';
    mode1Osc.frequency.setValueAtTime(freq * 1.593 * (1 + punch * 0.35), now);
    mode1Osc.frequency.exponentialRampToValueAtTime(freq * 1.593, now + 0.06);

    const mode1Amp = ctx.createGain();
    const overtoneLevel = peakGain * (0.18 + edgeRatio * 0.42);
    mode1Amp.gain.setValueAtTime(0.0001, now);
    mode1Amp.gain.linearRampToValueAtTime(overtoneLevel, now + 0.004);
    mode1Amp.gain.exponentialRampToValueAtTime(0.0001, now + effDecay * 0.45);

    const mode2Osc = ctx.createOscillator();
    mode2Osc.type = 'sine';
    mode2Osc.frequency.setValueAtTime(freq * 2.136, now);
    const mode2Amp = ctx.createGain();
    mode2Amp.gain.setValueAtTime(0.0001, now);
    mode2Amp.gain.linearRampToValueAtTime(overtoneLevel * 0.55, now + 0.003);
    mode2Amp.gain.exponentialRampToValueAtTime(0.0001, now + effDecay * 0.28);

    // 3. Acoustic shell resonant filter
    const shellFilter = ctx.createBiquadFilter();
    shellFilter.type = 'lowpass';
    shellFilter.frequency.setValueAtTime(
      Math.min(3600, Math.max(160, freq * (5.5 + punch * 7 + edgeRatio * 6))),
      now
    );
    shellFilter.frequency.exponentialRampToValueAtTime(
      Math.max(80, freq * 2.4),
      now + Math.min(0.45, effDecay * 0.6)
    );
    shellFilter.Q.value = Math.min(8, 1.4 + s.filterResonance * 0.28);

    // 4. Mallet / palm skin-slap transient noise burst
    let malletNoise: AudioBufferSourceNode | null = null;
    if (this.noiseBuffer) {
      malletNoise = ctx.createBufferSource();
      malletNoise.buffer = this.noiseBuffer;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(220 + freq * 3.2 + edgeRatio * 900, now);
      noiseFilter.Q.value = 1.6;

      const noiseAmp = ctx.createGain();
      const slapGain = peakGain * (0.28 + punch * 0.32);
      noiseAmp.gain.setValueAtTime(0.0001, now);
      noiseAmp.gain.linearRampToValueAtTime(slapGain, now + 0.002);
      noiseAmp.gain.exponentialRampToValueAtTime(0.0001, now + 0.032 + punch * 0.02);

      malletNoise.connect(noiseFilter);
      noiseFilter.connect(noiseAmp);
      noiseAmp.connect(this.preBus);
      malletNoise.start(now);
      malletNoise.stop(now + 0.07);
    }

    bodyOsc.connect(bodyAmp);
    mode1Osc.connect(mode1Amp);
    mode2Osc.connect(mode2Amp);

    bodyAmp.connect(shellFilter);
    mode1Amp.connect(shellFilter);
    mode2Amp.connect(shellFilter);
    shellFilter.connect(this.preBus);

    const stopAt = now + effDecay + 0.06;
    bodyOsc.start(now);
    mode1Osc.start(now);
    mode2Osc.start(now);
    bodyOsc.stop(stopAt);
    mode1Osc.stop(stopAt);
    mode2Osc.stop(stopAt);

    this.activeFreqHz = freq;
    this.lastTriggerTime = performance.now();
  }


  public async setDroneActive(active: boolean): Promise<void> {
    if (active) {
      if (this.droneVoice) return;
      const ctx = await this.ensureContext();
      this.droneVoice = this.buildVoice(ctx, 'drone', this.synth.baseFrequency, 0.9, true);
    } else if (this.droneVoice && this.ctx) {
      const v = this.droneVoice;
      this.droneVoice = null;
      const now = this.ctx.currentTime;
      v.amp.gain.cancelScheduledValues(now);
      v.amp.gain.setValueAtTime(Math.max(0.0001, v.amp.gain.value), now);
      v.amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      const stopTime = now + 0.22;
      try {
        v.osc1.stop(stopTime);
        v.osc2.stop(stopTime);
        v.subOsc.stop(stopTime);
        v.fmOsc.stop(stopTime);
        if (v.noiseSource) v.noiseSource.stop(stopTime);
      } catch {
        // Ignore
      }
    }
  }

  public stopAll(): void {
    this.setDroneActive(false);
    Array.from(this.voices.keys()).forEach((k) => this.noteOff(k));
  }

  // Live lossless WAV recorder
  public async startLiveRecording(): Promise<void> {
    const ctx = await this.ensureContext();
    if (this.isRecording) return;
    this.recLeft = [];
    this.recRight = [];
    this.isRecording = true;

    const proc = ctx.createScriptProcessor(4096, 2, 2);
    proc.onaudioprocess = (ev) => {
      if (!this.isRecording) return;
      const l = ev.inputBuffer.getChannelData(0);
      const r = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : l;
      this.recLeft.push(new Float32Array(l));
      this.recRight.push(new Float32Array(r));
    };

    this.limiter.connect(proc);
    // Connect to silent gain -> destination so ScriptProcessor runs in all browsers
    const silent = ctx.createGain();
    silent.gain.value = 0;
    proc.connect(silent);
    silent.connect(ctx.destination);
    this.recorderNode = proc;
  }

  public stopLiveRecording(bitDepth: 16 | 24 = 16): Blob | null {
    if (!this.isRecording || !this.ctx) return null;
    this.isRecording = false;
    if (this.recorderNode) {
      try {
        this.limiter.disconnect(this.recorderNode);
        this.recorderNode.disconnect();
      } catch {
        // Ignore
      }
      this.recorderNode = null;
    }
    if (this.recLeft.length === 0) return null;
    return encodeWavFromStereoChunks(this.recLeft, this.recRight, this.ctx.sampleRate, bitDepth);
  }

  public stopLiveRecordingWithBuffer(bitDepth: 16 | 24 = 16): {
    blob: Blob;
    audioBuffer: AudioBuffer;
  } | null {
    if (!this.isRecording || !this.ctx) return null;
    this.isRecording = false;
    if (this.recorderNode) {
      try {
        this.limiter.disconnect(this.recorderNode);
        this.recorderNode.disconnect();
      } catch {
        // Ignore
      }
      this.recorderNode = null;
    }
    if (this.recLeft.length === 0) return null;

    const totalFrames = this.recLeft.reduce((acc, c) => acc + c.length, 0);
    const sampleRate = this.ctx.sampleRate;
    const audioBuffer = this.ctx.createBuffer(2, Math.max(1, totalFrames), sampleRate);
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    let offset = 0;
    for (let i = 0; i < this.recLeft.length; i++) {
      ch0.set(this.recLeft[i], offset);
      ch1.set(this.recRight[i] || this.recLeft[i], offset);
      offset += this.recLeft[i].length;
    }

    const blob = encodeWavFromStereoChunks(this.recLeft, this.recRight, sampleRate, bitDepth);
    return { blob, audioBuffer };
  }

  public async decodeAudioDataBuffer(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = await this.ensureContext();
    return ctx.decodeAudioData(arrayBuffer.slice(0));
  }

  private bufferSourceNode: AudioBufferSourceNode | null = null;
  private bufferBandNodes: AudioNode[] = [];

  public stopBufferPlayback(): void {
    if (this.bufferSourceNode) {
      try {
        this.bufferSourceNode.onended = null;
        this.bufferSourceNode.stop();
        this.bufferSourceNode.disconnect();
      } catch {
        // Already stopped
      }
      this.bufferSourceNode = null;
    }
    for (const n of this.bufferBandNodes) {
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
    this.bufferBandNodes = [];
  }

  /**
   * Plays an AudioBuffer directly through the live analyser (animating the 3D Membrane,
   * Oscilloscope, and Haptic Engine!), with optional frequency-band isolation for stem auditioning.
   */
  public async playAudioBuffer(options: {
    buffer: AudioBuffer;
    offsetSec?: number;
    loop?: boolean;
    bandFilter?: { minHz: number; maxHz: number } | null;
    onEnded?: () => void;
  }): Promise<number> {
    const ctx = await this.ensureContext();
    this.stopBufferPlayback();

    const { buffer, offsetSec = 0, loop = false, bandFilter = null, onEnded } = options;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = loop;

    let tail: AudioNode = src;
    const created: AudioNode[] = [];

    if (bandFilter) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = Math.max(20, bandFilter.minHz);
      hp.Q.value = 0.85;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.min(18000, Math.max(bandFilter.minHz + 40, bandFilter.maxHz));
      lp.Q.value = 0.85;

      const makeup = ctx.createGain();
      makeup.gain.value = 1.35;

      tail.connect(hp);
      hp.connect(lp);
      lp.connect(makeup);
      tail = makeup;
      created.push(hp, lp, makeup);
    }

    // Route straight into limiter -> analyser -> destination so 3D Membrane & Haptics react live
    tail.connect(this.limiter);
    this.bufferSourceNode = src;
    this.bufferBandNodes = created;

    const clampedOffset = Math.max(0, Math.min(buffer.duration - 0.01, offsetSec));
    src.onended = () => {
      if (this.bufferSourceNode === src) {
        this.bufferSourceNode = null;
        if (onEnded) onEnded();
      }
    };
    src.start(0, clampedOffset);
    this.lastTriggerTime = performance.now();
    return ctx.currentTime;
  }

  public getCurrentAudioTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }


  public getTelemetry(): AudioTelemetry {
    if (!this.ctx || !this.analyser) {
      this.timeDomainBuf.fill(0);
      this.freqBuf.fill(0);
      return {
        timeDomain: this.timeDomainBuf,
        frequencyData: this.freqBuf,
        rms: 0,
        bassEnergy: 0,
        peakDb: -60,
        activeFreqHz: this.activeFreqHz,
        envStageProgress: 0,
        isPlaying: false,
      };
    }

    this.analyser.getFloatTimeDomainData(this.timeDomainBuf);
    this.analyser.getByteFrequencyData(this.freqBuf);

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.timeDomainBuf.length; i++) {
      const s = this.timeDomainBuf[i];
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sumSq / this.timeDomainBuf.length);
    const peakDb = peak > 0.0001 ? Math.max(-60, 20 * Math.log10(peak)) : -60;

    // Bass energy: bins 1..14 (~20 Hz - 300 Hz)
    let bassSum = 0;
    for (let i = 1; i <= 14; i++) {
      bassSum += this.freqBuf[i];
    }
    const bassEnergy = bassSum / (14 * 255);

    const elapsedSec = (performance.now() - this.lastTriggerTime) / 1000;
    const totalEnvSec = this.ampEnv.attack + this.ampEnv.hold + this.ampEnv.decay + this.ampEnv.release + 0.25;
    const envStageProgress =
      this.voices.size > 0 || this.droneVoice || elapsedSec < totalEnvSec
        ? Math.min(1, elapsedSec / Math.max(0.15, totalEnvSec))
        : 0;

    return {
      timeDomain: this.timeDomainBuf,
      frequencyData: this.freqBuf,
      rms,
      bassEnergy,
      peakDb,
      activeFreqHz: this.activeFreqHz,
      envStageProgress,
      isPlaying: rms > 0.002 || this.voices.size > 0 || this.droneVoice !== null,
    };
  }

  public dispose(): void {
    this.stopAll();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
