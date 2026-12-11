export type WaveformType = 'sine' | 'triangle' | 'sawtooth' | 'square';

export type FilterType = 'lowpass' | 'bandpass' | 'highpass' | 'notch';

export type PlaybackMode = 'oneshot' | 'drone' | 'loop' | 'keyboard' | 'pulse';

export interface EnvelopeParams {
  attack: number; // seconds (0.002 - 2.0)
  hold: number; // seconds (0 - 1.0)
  decay: number; // seconds (0.01 - 2.5)
  sustain: number; // 0 - 1
  release: number; // seconds (0.01 - 3.5)
  attackCurve: number; // -1 (log) to +1 (exp)
  decayCurve: number; // -1 to +1
  releaseCurve: number; // -1 to +1
}

export interface SynthParams {
  // Core tone & waveform
  osc1Wave: WaveformType;
  osc2Wave: WaveformType;
  osc2Mix: number; // 0 - 1
  osc2Detune: number; // -50 to +50 cents
  osc2Semitone: number; // -24 to +24
  subLevel: number; // 0 - 1
  subOctave: -1 | -2;
  fmAmount: number; // 0 - 1
  fmRatio: number; // 0.5 - 4
  noiseLevel: number; // 0 - 0.5

  // Primary pitch & wave behavior requested by user
  baseFrequency: number; // Hz (20 - 2000)
  amplitude: number; // 0 - 1.5
  damping: number; // 0 - 1 (stłumienie)
  responsiveness: number; // 0.05 - 1 (responsywność)
  playbackMode: PlaybackMode;
  pulseRateHz: number; // 0.5 - 16 Hz (for pulse mode)
  glide: number; // 0 - 0.5 s

  // Filter
  filterType: FilterType;
  filterCutoff: number; // 30 - 12000 Hz
  filterResonance: number; // 0.1 - 20 Q
  filterEnvAmount: number; // -4000 to +8000 Hz

  // Chassis & physical feel
  chassisResonanceFreq: number; // 40 - 180 Hz
  chassisResonanceGain: number; // 0 - 1
  hapticFeedback: boolean;
}

export interface SpatialParams {
  x: number; // -10 to +10 (left/right)
  y: number; // -5 to +5 (down/up)
  z: number; // -10 to +10 (front/back depth)
  autoOrbit: boolean;
  orbitSpeed: number; // 0.05 - 2.0 rev/s
  orbitRadius: number; // 1 - 8 m
  hrtfEnabled: boolean;
}

export type VstCategory = 'Dynamika' | 'Korekcja' | 'Przestrzeń' | 'Modulacja' | 'Rezonans' | 'Własna VST';

export interface VstParameter {
  key: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
}

export interface VstPlugin {
  id: string;
  name: string;
  format: 'VST3' | 'AU' | 'CLAP' | 'DSP';
  vendor: string;
  category: VstCategory;
  enabled: boolean;
  params: VstParameter[];
  customIrName?: string;
}

export interface SequencerStep {
  active: boolean;
  noteMidi: number;
  velocity: number; // 0.2 - 1.0
  accent: boolean;
  gate: number; // 0.2 - 1.0
}

export interface BassPreset {
  id: string;
  name: string;
  category: 'Sub-Bas' | 'Analog' | 'Acid' | 'Akustyczny' | 'FM' | 'Dron';
  description: string;
  synth: Partial<SynthParams>;
  ampEnv: EnvelopeParams;
  filterEnv: EnvelopeParams;
}

export interface PatternPreset {
  id: string;
  name: string;
  bpm: number;
  swing: number;
  steps: SequencerStep[];
}

export interface RecordedMidiEvent {
  midi: number;
  velocity: number;
  startSec: number;
  durationSec: number;
}

export interface AudioTelemetry {
  timeDomain: Float32Array;
  frequencyData: Uint8Array;
  rms: number;
  bassEnergy: number;
  peakDb: number;
  activeFreqHz: number;
  envStageProgress: number; // 0..1 visual playhead
  isPlaying: boolean;
}
