import { encodeWavFromAudioBuffer } from './exporters';
import { freqToNoteLabel } from '../data/bassPresets';
import { WaveformType } from '../types/synth';

export interface RecordingAcousticMetrics {
  durationSec: number;
  sampleRate: number;
  channels: number;
  peakDb: number;
  rmsDb: number;
  dynamicRangeDb: number;
  dominantPitchHz: number;
  dominantNoteLabel: string;
  spectralCentroidHz: number;
  transientCount: number;
  estimatedBpm: number;
  bandEnergy: {
    subBassPct: number; // 20 - 80 Hz
    bassBodyPct: number; // 80 - 250 Hz
    midRangePct: number; // 250 - 2000 Hz
    highAirPct: number; // 2000 - 12000 Hz
  };
  waveformPeaks: number[]; // 160 normalized peak bars for animated canvas
}

export interface SeparatedNote {
  midi: number;
  noteName: string;
  startSec: number;
  durationSec: number;
  velocity: number;
}

export interface SeparatedMelodicLine {
  id: string;
  name: string;
  role: 'sub-bass' | 'lead' | 'harmony' | 'rhythm' | string;
  description: string;
  freqMinHz: number;
  freqMaxHz: number;
  suggestedWave: WaveformType | string;
  notes: SeparatedNote[];
}

export interface AiAudioAnalysis {
  title: string;
  summary: string;
  detectedKey: string;
  estimatedBpm: number;
  genreMood: string;
  acousticInsights: string;
  productionTips: string[];
  melodicLines: SeparatedMelodicLine[];
}

/**
 * Computes real DSP acoustic metrics directly from an AudioBuffer:
 * peak/RMS dBFS, crest factor, autocorrelation fundamental pitch,
 * spectral centroid, 4-band frequency energy distribution, and transient BPM estimate.
 */
export function computeAcousticMetrics(buffer: AudioBuffer): RecordingAcousticMetrics {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;

  let peak = 0;
  let sumSq = 0;
  const mono = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const m = (ch0[i] + ch1[i]) * 0.5;
    mono[i] = m;
    const abs = Math.abs(m);
    if (abs > peak) peak = abs;
    sumSq += m * m;
  }

  const rms = Math.sqrt(sumSq / Math.max(1, len));
  const peakDb = peak > 1e-5 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
  const rmsDb = rms > 1e-5 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
  const dynamicRangeDb = Math.max(0, peakDb - rmsDb);

  // 160-bar waveform overview
  const barCount = 160;
  const blockSize = Math.max(1, Math.floor(len / barCount));
  const waveformPeaks: number[] = [];
  for (let b = 0; b < barCount; b++) {
    let maxB = 0;
    const start = b * blockSize;
    const end = Math.min(len, start + blockSize);
    for (let i = start; i < end; i++) {
      const a = Math.abs(mono[i]);
      if (a > maxB) maxB = a;
    }
    waveformPeaks.push(maxB);
  }

  // Transient detection via short-term energy jumps (20ms frames)
  const frameLen = Math.max(256, Math.floor(sr * 0.02));
  let prevEnergy = 0;
  const onsetTimes: number[] = [];
  for (let pos = 0; pos + frameLen < len; pos += frameLen) {
    let e = 0;
    for (let i = 0; i < frameLen; i++) {
      e += mono[pos + i] * mono[pos + i];
    }
    e = Math.sqrt(e / frameLen);
    const tSec = pos / sr;
    if (e > Math.max(0.03, rms * 0.75) && e > prevEnergy * 1.65) {
      if (onsetTimes.length === 0 || tSec - onsetTimes[onsetTimes.length - 1] > 0.14) {
        onsetTimes.push(tSec);
      }
    }
    prevEnergy = prevEnergy * 0.5 + e * 0.5;
  }

  // Estimate BPM from inter-onset intervals
  let estimatedBpm = 118;
  if (onsetTimes.length >= 3) {
    const intervals: number[] = [];
    for (let i = 1; i < onsetTimes.length; i++) {
      const dt = onsetTimes[i] - onsetTimes[i - 1];
      if (dt >= 0.22 && dt <= 1.2) intervals.push(dt);
    }
    if (intervals.length > 0) {
      intervals.sort((a, b) => a - b);
      const medianDt = intervals[Math.floor(intervals.length / 2)];
      let rawBpm = 60 / medianDt;
      while (rawBpm < 70) rawBpm *= 2;
      while (rawBpm > 165) rawBpm /= 2;
      estimatedBpm = Math.round(rawBpm);
    }
  }

  // Fundamental pitch detection via autocorrelation on loudest window
  let bestWinStart = 0;
  let bestWinEnergy = 0;
  const pitchWin = Math.min(len, 4096);
  const stride = Math.max(1024, Math.floor(len / 12));
  for (let s = 0; s + pitchWin <= len; s += stride) {
    let e = 0;
    for (let i = 0; i < pitchWin; i += 4) e += mono[s + i] * mono[s + i];
    if (e > bestWinEnergy) {
      bestWinEnergy = e;
      bestWinStart = s;
    }
  }

  let dominantPitchHz = 55;
  if (bestWinEnergy > 1e-4 && pitchWin >= 1024) {
    const minLag = Math.max(16, Math.floor(sr / 900));
    const maxLag = Math.min(Math.floor(pitchWin / 2), Math.floor(sr / 28));
    let bestCorr = -1;
    let bestLag = Math.floor(sr / 55);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < pitchWin - lag; i += 2) {
        corr += mono[bestWinStart + i] * mono[bestWinStart + i + lag];
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    dominantPitchHz = Math.max(25, Math.min(1200, sr / bestLag));
  }

  // Lightweight DFT across 48 logarithmically spaced frequencies (25 Hz - 10 kHz)
  // for Spectral Centroid and 4-band energy distribution
  const dftLen = Math.min(len - bestWinStart, 2048);
  const testFreqs: number[] = [];
  for (let k = 0; k < 48; k++) {
    testFreqs.push(25 * Math.pow(10000 / 25, k / 47));
  }
  let subE = 0;
  let bassE = 0;
  let midE = 0;
  let highE = 0;
  let weightedFreqSum = 0;
  let totalMag = 0;

  for (const f of testFreqs) {
    const w = (2 * Math.PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = 0; n < dftLen; n += 2) {
      const sample = mono[bestWinStart + n];
      re += sample * Math.cos(w * n);
      im -= sample * Math.sin(w * n);
    }
    const mag = Math.hypot(re, im);
    weightedFreqSum += f * mag;
    totalMag += mag;
    if (f < 80) subE += mag;
    else if (f < 250) bassE += mag;
    else if (f < 2000) midE += mag;
    else highE += mag;
  }

  const bandTotal = Math.max(1e-6, subE + bassE + midE + highE);
  const spectralCentroidHz = totalMag > 1e-6 ? weightedFreqSum / totalMag : 220;

  return {
    durationSec: buffer.duration,
    sampleRate: sr,
    channels: buffer.numberOfChannels,
    peakDb: Number(peakDb.toFixed(1)),
    rmsDb: Number(rmsDb.toFixed(1)),
    dynamicRangeDb: Number(dynamicRangeDb.toFixed(1)),
    dominantPitchHz: Number(dominantPitchHz.toFixed(1)),
    dominantNoteLabel: freqToNoteLabel(dominantPitchHz),
    spectralCentroidHz: Math.round(spectralCentroidHz),
    transientCount: onsetTimes.length,
    estimatedBpm,
    bandEnergy: {
      subBassPct: Math.round((subE / bandTotal) * 100),
      bassBodyPct: Math.round((bassE / bandTotal) * 100),
      midRangePct: Math.round((midE / bandTotal) * 100),
      highAirPct: Math.round((highE / bandTotal) * 100),
    },
    waveformPeaks,
  };
}

/**
 * Downsamples an AudioBuffer to compact 16 kHz mono 16-bit WAV Base64 (capped at 25s)
 * for fast, reliable upload to our server-side Gemini audio analysis endpoint.
 */
export async function audioBufferToCompactWavBase64(buffer: AudioBuffer): Promise<string> {
  const targetSr = 16000;
  const maxDur = Math.min(25, Math.max(0.5, buffer.duration));
  const targetFrames = Math.ceil(maxDur * targetSr);

  const offline = new OfflineAudioContext(1, targetFrames, targetSr);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  const wavBlob = encodeWavFromAudioBuffer(rendered, 16);

  const arrayBuf = await wavBlob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
