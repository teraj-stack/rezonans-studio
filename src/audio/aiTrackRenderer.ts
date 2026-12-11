import { midiToFreq } from '../data/bassPresets';
import { createProceduralImpulse, createSaturationCurve, encodeWavFromAudioBuffer } from './exporters';
import { AiAudioAnalysis, SeparatedMelodicLine } from './recordingAnalysis';

export interface AiSynthProfile {
  reverbMix: number;
  delayMix: number;
  saturationDrive: number;
  filterCutoffHz: number;
}

export interface GeneratedMusicComposition extends AiAudioAnalysis {
  synthProfile?: AiSynthProfile;
}

export interface RenderedAiTrack {
  audioBuffer: AudioBuffer;
  wavBlob: Blob;
}

function createWhiteNoiseBuffer(ctx: BaseAudioContext, seconds = 2): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function mapOscType(wave?: string): OscillatorType {
  if (wave === 'sine' || wave === 'triangle' || wave === 'sawtooth' || wave === 'square') {
    return wave;
  }
  return 'sawtooth';
}

/**
 * Converts a base64-encoded audio payload (e.g. from Google Lyria 3) to an ArrayBuffer.
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Renders a multi-track Gemini AI composition into a studio-mastered 44.1 kHz Stereo AudioBuffer + WAV Blob
 * using OfflineAudioContext so it loads identically to a real uploaded audio track.
 */
export async function renderAiCompositionToTrack(
  composition: GeneratedMusicComposition,
  durationSec: number
): Promise<RenderedAiTrack> {
  const sampleRate = 44100;
  const safeDuration = Math.max(4, Math.min(36, durationSec + 1.4));
  const offline = new OfflineAudioContext(2, Math.floor(sampleRate * safeDuration), sampleRate);

  const profile: AiSynthProfile = {
    reverbMix: Math.max(0.06, Math.min(0.55, composition.synthProfile?.reverbMix ?? 0.28)),
    delayMix: Math.max(0.04, Math.min(0.45, composition.synthProfile?.delayMix ?? 0.22)),
    saturationDrive: Math.max(0.05, Math.min(0.45, composition.synthProfile?.saturationDrive ?? 0.18)),
    filterCutoffHz: Math.max(650, Math.min(6800, composition.synthProfile?.filterCutoffHz ?? 2400)),
  };

  // Master studio chain: Mix Bus -> Analog Warmth -> Compressor -> Master Gain -> Output
  const dryBus = offline.createGain();
  dryBus.gain.value = 0.88;

  const reverbSend = offline.createGain();
  reverbSend.gain.value = profile.reverbMix;

  const convolver = offline.createConvolver();
  convolver.buffer = createProceduralImpulse(offline, 1.15, 3400);

  const delaySend = offline.createGain();
  delaySend.gain.value = profile.delayMix;

  const bpm = Math.max(55, Math.min(180, composition.estimatedBpm || 116));
  const dottedEighth = (60 / bpm) * 0.75;
  const delayL = offline.createDelay(1.5);
  delayL.delayTime.value = Math.min(1.2, dottedEighth);
  const delayFb = offline.createGain();
  delayFb.gain.value = 0.34;
  const delayLp = offline.createBiquadFilter();
  delayLp.type = 'lowpass';
  delayLp.frequency.value = 2600;

  delaySend.connect(delayL);
  delayL.connect(delayLp);
  delayLp.connect(delayFb);
  delayFb.connect(delayL);

  const masterPre = offline.createGain();
  masterPre.gain.value = 0.92;

  const warmLowShelf = offline.createBiquadFilter();
  warmLowShelf.type = 'lowshelf';
  warmLowShelf.frequency.value = 85;
  warmLowShelf.gain.value = 2.5;

  const airShelf = offline.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 6500;
  airShelf.gain.value = 1.6;

  const saturator = offline.createWaveShaper();
  saturator.curve = createSaturationCurve(profile.saturationDrive);
  saturator.oversample = 'none';

  const limiter = offline.createDynamicsCompressor();
  limiter.threshold.value = -9;
  limiter.knee.value = 10;
  limiter.ratio.value = 5.5;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.14;

  const masterOut = offline.createGain();
  masterOut.gain.value = 0.92;

  // Fade out smoothly in the final 0.45s
  masterOut.gain.setValueAtTime(0.92, Math.max(0.5, safeDuration - 0.5));
  masterOut.gain.linearRampToValueAtTime(0.0001, safeDuration - 0.02);

  dryBus.connect(masterPre);
  reverbSend.connect(convolver);
  convolver.connect(masterPre);
  delayLp.connect(masterPre);

  masterPre.connect(warmLowShelf);
  warmLowShelf.connect(airShelf);
  airShelf.connect(saturator);
  saturator.connect(limiter);
  limiter.connect(masterOut);
  masterOut.connect(offline.destination);

  const noiseBuf = createWhiteNoiseBuffer(offline, 1.5);
  const lines: SeparatedMelodicLine[] = Array.isArray(composition.melodicLines)
    ? composition.melodicLines
    : [];

  for (const line of lines) {
    const role = String(line.role || 'lead').toLowerCase();
    const notes = Array.isArray(line.notes) ? line.notes : [];

    for (const note of notes) {
      const start = Math.max(0.02, Math.min(durationSec - 0.05, Number(note.startSec) || 0));
      const dur = Math.max(0.07, Math.min(5.0, Number(note.durationSec) || 0.35));
      const vel = Math.max(0.18, Math.min(1.0, Number(note.velocity) || 0.78));
      const midi = Math.max(24, Math.min(92, Math.round(Number(note.midi) || 48)));
      const freq = midiToFreq(midi);

      if (role === 'sub-bass') {
        // Punchy analog sub-bass (clean fundamental + filtered harmonic body)
        const subOsc = offline.createOscillator();
        subOsc.type = 'sine';
        subOsc.frequency.setValueAtTime(freq, start);

        const bodyOsc = offline.createOscillator();
        bodyOsc.type = mapOscType(line.suggestedWave === 'sine' ? 'triangle' : line.suggestedWave);
        bodyOsc.frequency.setValueAtTime(freq, start);

        const bodyFilter = offline.createBiquadFilter();
        bodyFilter.type = 'lowpass';
        bodyFilter.Q.value = 2.6;
        bodyFilter.frequency.setValueAtTime(Math.min(720, freq * 5.2), start);
        bodyFilter.frequency.exponentialRampToValueAtTime(Math.max(95, freq * 1.9), start + Math.min(0.28, dur));

        const subGain = offline.createGain();
        subGain.gain.setValueAtTime(0.0001, start);
        subGain.gain.linearRampToValueAtTime(0.36 * vel, start + 0.012);
        subGain.gain.exponentialRampToValueAtTime(0.24 * vel, start + Math.min(0.2, dur));
        subGain.gain.exponentialRampToValueAtTime(0.0001, start + dur + 0.14);

        const bodyGain = offline.createGain();
        bodyGain.gain.setValueAtTime(0.0001, start);
        bodyGain.gain.linearRampToValueAtTime(0.18 * vel, start + 0.01);
        bodyGain.gain.exponentialRampToValueAtTime(0.0001, start + dur + 0.12);

        subOsc.connect(subGain);
        subGain.connect(dryBus);

        bodyOsc.connect(bodyFilter);
        bodyFilter.connect(bodyGain);
        bodyGain.connect(dryBus);

        subOsc.start(start);
        bodyOsc.start(start);
        subOsc.stop(start + dur + 0.18);
        bodyOsc.stop(start + dur + 0.18);
      } else if (role === 'harmony') {
        // Lush wide 3-voice detuned stereo pad / chord stab
        const chordIntervals = [0, 7, 12];
        const detunes = [-8, 0, 8];
        const pans = [-0.45, 0, 0.45];

        chordIntervals.forEach((semi, idx) => {
          const osc = offline.createOscillator();
          osc.type = idx === 1 ? 'triangle' : 'sawtooth';
          osc.frequency.setValueAtTime(midiToFreq(midi + semi), start);
          osc.detune.setValueAtTime(detunes[idx], start);

          const lp = offline.createBiquadFilter();
          lp.type = 'lowpass';
          lp.Q.value = 1.4;
          lp.frequency.setValueAtTime(Math.min(profile.filterCutoffHz, 1650), start);
          lp.frequency.exponentialRampToValueAtTime(Math.max(380, profile.filterCutoffHz * 0.45), start + dur + 0.5);

          const g = offline.createGain();
          const atk = Math.min(0.26, dur * 0.35);
          g.gain.setValueAtTime(0.0001, start);
          g.gain.linearRampToValueAtTime(0.085 * vel, start + atk);
          g.gain.setValueAtTime(0.075 * vel, start + Math.max(atk + 0.02, dur * 0.78));
          g.gain.exponentialRampToValueAtTime(0.0001, start + dur + 0.75);

          const panner = offline.createStereoPanner();
          panner.pan.value = pans[idx];

          osc.connect(lp);
          lp.connect(g);
          g.connect(panner);
          panner.connect(dryBus);
          panner.connect(reverbSend);

          osc.start(start);
          osc.stop(start + dur + 0.8);
        });
      } else if (role === 'rhythm') {
        if (midi <= 40) {
          // Deep studio 808/Techno kick drum
          const osc = offline.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(148, start);
          osc.frequency.exponentialRampToValueAtTime(44, start + 0.095);

          const gain = offline.createGain();
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.linearRampToValueAtTime(0.46 * vel, start + 0.004);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);

          osc.connect(gain);
          gain.connect(dryBus);
          osc.start(start);
          osc.stop(start + 0.36);
        } else if (midi <= 54) {
          // Crisp analog snare / clap
          const noise = offline.createBufferSource();
          noise.buffer = noiseBuf;
          const bp = offline.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1850;
          bp.Q.value = 0.8;

          const nGain = offline.createGain();
          nGain.gain.setValueAtTime(0.24 * vel, start);
          nGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);

          const tone = offline.createOscillator();
          tone.type = 'triangle';
          tone.frequency.setValueAtTime(210, start);
          tone.frequency.exponentialRampToValueAtTime(120, start + 0.07);
          const tGain = offline.createGain();
          tGain.gain.setValueAtTime(0.18 * vel, start);
          tGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);

          noise.connect(bp);
          bp.connect(nGain);
          nGain.connect(dryBus);
          nGain.connect(reverbSend);
          tone.connect(tGain);
          tGain.connect(dryBus);

          noise.start(start);
          noise.stop(start + 0.18);
          tone.start(start);
          tone.stop(start + 0.1);
        } else {
          // Shimmering tight hi-hat
          const noise = offline.createBufferSource();
          noise.buffer = noiseBuf;
          const hp = offline.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.value = 6800;

          const hGain = offline.createGain();
          hGain.gain.setValueAtTime(0.13 * vel, start);
          hGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.065);

          const panner = offline.createStereoPanner();
          panner.pan.value = (midi % 2 === 0 ? 1 : -1) * 0.25;

          noise.connect(hp);
          hp.connect(hGain);
          hGain.connect(panner);
          panner.connect(dryBus);
          noise.start(start);
          noise.stop(start + 0.08);
        }
      } else {
        // Expressive stereo Lead / Pluck melody with resonant filter envelope + dub delay
        const osc1 = offline.createOscillator();
        osc1.type = mapOscType(line.suggestedWave);
        osc1.frequency.setValueAtTime(freq, start);

        const osc2 = offline.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freq * 2, start);
        osc2.detune.setValueAtTime(5, start);

        const filter = offline.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 3.2;
        filter.frequency.setValueAtTime(Math.min(7200, profile.filterCutoffHz * 1.6), start);
        filter.frequency.exponentialRampToValueAtTime(Math.max(420, profile.filterCutoffHz * 0.45), start + Math.min(0.45, dur));

        const g = offline.createGain();
        g.gain.setValueAtTime(0.0001, start);
        g.gain.linearRampToValueAtTime(0.16 * vel, start + 0.015);
        g.gain.exponentialRampToValueAtTime(0.095 * vel, start + Math.max(0.05, dur * 0.65));
        g.gain.exponentialRampToValueAtTime(0.0001, start + dur + 0.28);

        const osc2Mix = offline.createGain();
        osc2Mix.gain.value = 0.26;

        const panner = offline.createStereoPanner();
        panner.pan.value = Math.sin(start * 1.4) * 0.35;

        osc1.connect(filter);
        osc2.connect(osc2Mix);
        osc2Mix.connect(filter);
        filter.connect(g);
        g.connect(panner);
        panner.connect(dryBus);
        panner.connect(delaySend);
        panner.connect(reverbSend);

        osc1.start(start);
        osc2.start(start);
        osc1.stop(start + dur + 0.32);
        osc2.stop(start + dur + 0.32);
      }
    }
  }

  const audioBuffer = await offline.startRendering();
  const wavBlob = encodeWavFromAudioBuffer(audioBuffer, 16);
  return { audioBuffer, wavBlob };
}
