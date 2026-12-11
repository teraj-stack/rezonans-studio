import { AudioTelemetry } from '../types/synth';

export type HapticMode = 'continuous' | 'transient' | 'resonant' | 'off';

export interface HapticConfig {
  enabled: boolean;
  mode: HapticMode;
  intensity: number; // 0 - 1
  subCutoffHz: number; // 40 - 180 Hz upper bound for sub-bass trigger
  chassisFreqHz: number; // 40 - 180 Hz simulated enclosure resonance peak
  threshold: number; // 0.05 - 0.65 trigger threshold
  visualChassisShake: boolean;
}

export interface HapticTelemetry {
  motorForce: number; // 0 - 1 live haptic actuator drive
  subBandEnergy: number; // 20 - 65 Hz
  punchBandEnergy: number; // 65 - 125 Hz
  chassisResonanceFactor: number; // 0 - 1 proximity to enclosure resonance
  dominantSubHz: number;
  vibrateSupported: boolean;
  gamepadConnected: boolean;
  lastPulseMs: number;
  isVibrating: boolean;
}

export const DEFAULT_HAPTIC_CONFIG: HapticConfig = {
  enabled: true,
  mode: 'resonant',
  intensity: 0.78,
  subCutoffHz: 120,
  chassisFreqHz: 68,
  threshold: 0.14,
  visualChassisShake: true,
};

/**
 * Dedicated Sub-Bass Haptic Engine.
 * Translates low-frequency spectral energy (20–180 Hz) into:
 * 1) Device vibration motor bursts (Web Vibration API `navigator.vibrate`)
 * 2) Dual-rumble Gamepad haptic actuators (when connected)
 * 3) Calibrated physical chassis resonance force for tactile visual feedback
 */
export class HapticEngine {
  private config: HapticConfig;
  private prevSubEnergy = 0;
  private smoothedForce = 0;
  private lastVibrateAt = 0;
  private lastPulseMs = 0;
  private vibratingUntil = 0;
  private vibrateSupported: boolean;

  constructor(initialConfig: HapticConfig = DEFAULT_HAPTIC_CONFIG) {
    this.config = { ...initialConfig };
    this.vibrateSupported =
      typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  public updateConfig(next: HapticConfig): void {
    this.config = { ...next };
    if (!next.enabled || next.mode === 'off') {
      this.stopMotor();
    }
  }

  public stopMotor(): void {
    this.smoothedForce = 0;
    this.vibratingUntil = 0;
    if (this.vibrateSupported) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore restricted vibration calls
      }
    }
  }

  /**
   * Manually test the haptic vibration motor with a calibrated sub-bass sweep pulse.
   */
  public testPulse(freqHz = 62): void {
    const now = performance.now();
    const duration = Math.round(35 + this.config.intensity * 65);
    this.lastPulseMs = duration;
    this.smoothedForce = Math.max(0.75, this.config.intensity);
    this.vibratingUntil = now + duration + 120;

    if (this.vibrateSupported) {
      try {
        // Modulated sub-bass double-thump pattern
        const gap = Math.max(18, Math.round(1000 / Math.max(25, freqHz)));
        navigator.vibrate([duration, gap, Math.round(duration * 0.6)]);
      } catch {
        // Ignore
      }
    }
    this.driveGamepadRumble(this.config.intensity, this.config.intensity * 0.5, duration + 60);
  }

  private getConnectedGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) return p;
    }
    return null;
  }

  private driveGamepadRumble(strong: number, weak: number, durationMs: number): boolean {
    const pad = this.getConnectedGamepad();
    if (!pad) return false;
    const actuator = (pad as unknown as {
      vibrationActuator?: {
        playEffect?: (
          type: string,
          params: {
            startDelay: number;
            duration: number;
            weakMagnitude: number;
            strongMagnitude: number;
          }
        ) => Promise<void>;
      };
    }).vibrationActuator;

    if (actuator && typeof actuator.playEffect === 'function') {
      try {
        actuator
          .playEffect('dual-rumble', {
            startDelay: 0,
            duration: Math.max(20, Math.min(250, durationMs)),
            strongMagnitude: Math.max(0, Math.min(1, strong)),
            weakMagnitude: Math.max(0, Math.min(1, weak)),
          })
          .catch(() => {});
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Processes live audio FFT telemetry each animation frame and drives haptic actuators.
   */
  public processFrame(telemetry: AudioTelemetry, sampleRate = 44100): HapticTelemetry {
    const now = performance.now();
    const freqData = telemetry.frequencyData;
    const binHz = sampleRate / (freqData.length * 2); // ~21.5 Hz per bin at 2048 FFT

    // Band 1: Deep Sub-Bass (20 - 65 Hz) -> bins 1..3
    const subEndBin = Math.max(2, Math.min(freqData.length - 1, Math.round(65 / binHz)));
    // Band 2: Punch / Enclosure Bass (65 - subCutoffHz)
    const cutoffEndBin = Math.max(
      subEndBin + 1,
      Math.min(freqData.length - 1, Math.round(this.config.subCutoffHz / binHz))
    );

    let subSum = 0;
    let maxBinVal = 0;
    let maxBinIdx = 1;

    for (let i = 1; i <= subEndBin; i++) {
      const v = freqData[i] / 255;
      subSum += v;
      if (freqData[i] > maxBinVal) {
        maxBinVal = freqData[i];
        maxBinIdx = i;
      }
    }
    const subBandEnergy = subSum / Math.max(1, subEndBin);

    let punchSum = 0;
    for (let i = subEndBin + 1; i <= cutoffEndBin; i++) {
      const v = freqData[i] / 255;
      punchSum += v;
      if (freqData[i] > maxBinVal) {
        maxBinVal = freqData[i];
        maxBinIdx = i;
      }
    }
    const punchBandEnergy = punchSum / Math.max(1, cutoffEndBin - subEndBin);

    const dominantSubHz =
      maxBinVal > 12
        ? Math.min(this.config.subCutoffHz, Math.max(22, maxBinIdx * binHz))
        : telemetry.activeFreqHz;

    // Enclosure Helmholtz resonance curve around chassisFreqHz
    const freqDist = Math.abs(telemetry.activeFreqHz - this.config.chassisFreqHz);
    const bandwidth = Math.max(20, this.config.chassisFreqHz * 0.45);
    const chassisResonanceFactor = Math.exp(-Math.pow(freqDist / bandwidth, 2));

    const combinedSub = Math.min(1, subBandEnergy * 0.72 + punchBandEnergy * 0.48 + telemetry.rms * 0.25);
    const deltaSub = combinedSub - this.prevSubEnergy;
    this.prevSubEnergy = combinedSub;

    let targetForce = 0;
    if (this.config.enabled && this.config.mode !== 'off') {
      if (this.config.mode === 'continuous') {
        targetForce = combinedSub > this.config.threshold ? combinedSub * this.config.intensity : 0;
      } else if (this.config.mode === 'transient') {
        if (deltaSub > 0.045 && combinedSub > this.config.threshold) {
          targetForce = Math.min(1, (combinedSub + deltaSub * 2.2) * this.config.intensity);
        }
      } else if (this.config.mode === 'resonant') {
        const boost = 0.55 + chassisResonanceFactor * 0.85;
        targetForce =
          combinedSub > this.config.threshold
            ? Math.min(1, combinedSub * boost * this.config.intensity)
            : 0;
      }
    }

    // Smooth decay for physical inertia of device chassis
    if (targetForce > this.smoothedForce) {
      this.smoothedForce += (targetForce - this.smoothedForce) * 0.55;
    } else {
      this.smoothedForce *= 0.86;
    }

    // Trigger physical vibration motor with intelligent throttling so mobile hardware stays crisp
    const minIntervalMs = this.config.mode === 'transient' ? 85 : 110;
    const gamepadConnected = this.getConnectedGamepad() !== null;

    if (
      this.config.enabled &&
      this.config.mode !== 'off' &&
      targetForce > 0.12 &&
      now - this.lastVibrateAt >= minIntervalMs
    ) {
      // Lower frequency = longer, heavier vibration pulse
      const freqWeight = Math.max(0.6, Math.min(1.45, 95 / Math.max(30, dominantSubHz)));
      const pulseMs = Math.round(Math.max(12, Math.min(85, targetForce * 52 * freqWeight)));
      this.lastVibrateAt = now;
      this.lastPulseMs = pulseMs;
      this.vibratingUntil = now + pulseMs + 40;

      if (this.vibrateSupported) {
        try {
          navigator.vibrate(pulseMs);
        } catch {
          // Ignore blocked vibration before gesture
        }
      }
      if (gamepadConnected) {
        this.driveGamepadRumble(
          Math.min(1, targetForce * 1.1),
          Math.min(1, punchBandEnergy * this.config.intensity * 0.7),
          pulseMs + 30
        );
      }
    }

    return {
      motorForce: Math.min(1, this.smoothedForce),
      subBandEnergy,
      punchBandEnergy,
      chassisResonanceFactor,
      dominantSubHz,
      vibrateSupported: this.vibrateSupported,
      gamepadConnected,
      lastPulseMs: this.lastPulseMs,
      isVibrating: now < this.vibratingUntil || this.smoothedForce > 0.16,
    };
  }
}
