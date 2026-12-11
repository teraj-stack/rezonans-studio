import React, { useEffect, useRef, useState } from 'react';
import { AudioEngine } from '../audio/AudioEngine';
import { freqToNoteLabel } from '../data/bassPresets';
import { PlaybackMode, SynthParams } from '../types/synth';

interface WaveformVisualizerProps {
  audioEngine: AudioEngine;
  synth: SynthParams;
  onChangeSynth: (patch: Partial<SynthParams>) => void;
  onTriggerOneShot: () => void;
}

const PLAYBACK_MODES: { id: PlaybackMode; label: string }[] = [
  { id: 'loop', label: 'Pętla' },
  { id: 'drone', label: 'Dron' },
  { id: 'oneshot', label: 'Impuls' },
  { id: 'pulse', label: 'Pulsacja' },
  { id: 'keyboard', label: 'Klawiatura' },
];

const QUICK_FREQS = [
  { label: 'D1 · 36.7 Hz', hz: 36.71 },
  { label: 'E1 · 41.2 Hz', hz: 41.2 },
  { label: 'A1 · 55.0 Hz', hz: 55.0 },
  { label: 'C2 · 65.4 Hz', hz: 65.41 },
  { label: 'A2 · 110 Hz', hz: 110.0 },
];

export const WaveformVisualizer: React.FC<WaveformVisualizerProps> = ({
  audioEngine,
  synth,
  onChangeSynth,
  onTriggerOneShot,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const synthRef = useRef(synth);
  synthRef.current = synth;

  const [showSpectrum, setShowSpectrum] = useState(true);
  const [readout, setReadout] = useState({ peakDb: -60, rms: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastReadout = 0;
    const smoothedWave = new Float32Array(512);

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(110, Math.floor(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Matte oscilloscope screen background
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, w, h);

      // Precision calibration graticule
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 8; gx++) {
        const x = Math.round((w / 8) * gx) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let gy = 1; gy < 4; gy++) {
        const y = Math.round((h / 4) * gy) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Zero axis hairline
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.beginPath();
      ctx.moveTo(0, h / 2 + 0.5);
      ctx.lineTo(w, h / 2 + 0.5);
      ctx.stroke();

      const tel = audioEngine.getTelemetry();
      const s = synthRef.current;

      // Optional low-frequency spectrum bars in background
      if (showSpectrum) {
        const barCount = 48;
        const barW = w / barCount;
        ctx.fillStyle = 'rgba(34, 211, 238, 0.14)';
        for (let i = 0; i < barCount; i++) {
          // Logarithmic focus on bass & low-mid bins
          const binIdx = Math.min(tel.frequencyData.length - 1, Math.floor(Math.pow(i / barCount, 1.65) * 180) + 1);
          const mag = (tel.frequencyData[binIdx] || 0) / 255;
          const barH = mag * (h * 0.78);
          ctx.fillRect(i * barW + 1, h - barH, Math.max(1, barW - 2), barH);
        }
      }

      // Damping decay reference envelope guide (subtle dotted curve)
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const envMaxH = (h * 0.42) * Math.min(1.1, s.amplitude);
      for (let x = 0; x <= w; x += 6) {
        const normX = x / w;
        const envY = envMaxH * Math.exp(-s.damping * normX * 3.2);
        const py = h / 2 - envY;
        if (x === 0) ctx.moveTo(x, py);
        else ctx.lineTo(x, py);
      }
      ctx.stroke();
      ctx.restore();

      // Zero-crossing trigger search for crisp stationary oscilloscope waveform
      const td = tel.timeDomain;
      let startIdx = 0;
      for (let i = 1; i < td.length - 512; i++) {
        if (td[i - 1] <= 0 && td[i] > 0) {
          startIdx = i;
          break;
        }
      }

      // Responsiveness controls trace smoothing alpha
      const alpha = Math.max(0.12, Math.min(0.95, s.responsiveness));
      const drawSamples = 512;

      ctx.beginPath();
      for (let i = 0; i < drawSamples; i++) {
        const raw = tel.isPlaying
          ? td[startIdx + i] || 0
          : // Subtle preview of configured oscillator wave when idle
            Math.sin((i / drawSamples) * Math.PI * 2 * Math.max(1, Math.min(10, s.baseFrequency / 28))) *
            0.22 *
            s.amplitude *
            Math.exp(-s.damping * (i / drawSamples) * 2.2);

        smoothedWave[i] = smoothedWave[i] + (raw - smoothedWave[i]) * alpha;
        const x = (i / (drawSamples - 1)) * w;
        const y = h / 2 - smoothedWave[i] * (h * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      // Subtle glow pass + crisp amber phosphor trace
      ctx.strokeStyle = tel.isPlaying ? 'rgba(245, 158, 11, 0.28)' : 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.strokeStyle = tel.isPlaying ? '#f59e0b' : '#64748b';
      ctx.lineWidth = 1.75;
      ctx.stroke();

      ctx.restore();

      if (now - lastReadout > 85) {
        lastReadout = now;
        setReadout({ peakDb: tel.peakDb, rms: tel.rms });
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [audioEngine, showSpectrum]);

  const handleManualNumber = (key: keyof SynthParams, val: string, min: number, max: number) => {
    const parsed = parseFloat(val);
    if (!Number.isNaN(parsed)) {
      onChangeSynth({ [key]: Math.max(min, Math.min(max, parsed)) });
    }
  };

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-3.5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Oscyloskop i Parametry Fali
          </h3>
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span className="text-amber-400">{synth.baseFrequency.toFixed(2)} Hz</span>
            <span aria-hidden="true">·</span>
            <span>{freqToNoteLabel(synth.baseFrequency)}</span>
            <span aria-hidden="true">·</span>
            <span>Szczyt {readout.peakDb > -59 ? `${readout.peakDb.toFixed(1)} dB` : '-∞ dB'}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSpectrum((v) => !v)}
            className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap shrink-0 ${
              showSpectrum
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                : 'bg-[#171b26] text-slate-400 border-[#262d3d] hover:text-slate-200'
            }`}
          >
            Widmo FFT
          </button>
          <button
            type="button"
            onClick={onTriggerOneShot}
            className="hw-btn px-3 py-1 text-[11px] font-semibold rounded bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
          >
            Wyzwól Ton
          </button>
        </div>
      </div>

      {/* Oscilloscope Canvas */}
      <div className="relative h-[132px] w-full rounded border border-[#1d2330] overflow-hidden bg-[#090b10]">
        <canvas ref={canvasRef} className="w-full h-full block" />
        {/* Peak level micro-bar */}
        <div className="pointer-events-none absolute right-2 top-2 bottom-2 w-1.5 bg-[#161a24] rounded-xs overflow-hidden flex flex-col justify-end">
          <div
            className="w-full bg-amber-400 transition-transform duration-75"
            style={{
              height: `${Math.min(100, Math.round(readout.rms * 280))}%`,
            }}
          />
        </div>
      </div>

      {/* Playback mode selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-400">Sposób odtwarzania</span>
        <div className="flex items-center gap-1 bg-[#0b0d12] p-1 rounded-md border border-[#1e2430] overflow-x-auto">
          {PLAYBACK_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChangeSynth({ playbackMode: m.id })}
              className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
                synth.playbackMode === m.id
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Core Wave Parameters with Slider + Manual Numeric Input */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[#1c222e]">
        {/* Frequency Hz */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="param-freq" className="text-xs font-medium text-slate-300">
              Częstotliwość tonu
            </label>
            <div className="flex items-center gap-1">
              <input
                id="param-freq"
                type="number"
                min={20}
                max={2000}
                step={0.1}
                value={Number(synth.baseFrequency.toFixed(2))}
                onChange={(e) => handleManualNumber('baseFrequency', e.target.value, 20, 2000)}
                className="w-20 bg-[#0b0d12] border border-[#252c3b] focus:border-amber-500 outline-none rounded px-2 py-0.5 text-right text-xs font-mono tabular-nums text-amber-300"
              />
              <span className="text-[11px] font-mono text-slate-500">Hz</span>
            </div>
          </div>
          <input
            type="range"
            min={20}
            max={440}
            step={0.1}
            value={Math.min(440, synth.baseFrequency)}
            onChange={(e) => onChangeSynth({ baseFrequency: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
          <div className="flex flex-wrap gap-1 pt-0.5">
            {QUICK_FREQS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => onChangeSynth({ baseFrequency: q.hz })}
                className={`hw-btn px-1.5 py-0.5 text-[10px] font-mono rounded border whitespace-nowrap ${
                  Math.abs(synth.baseFrequency - q.hz) < 0.35
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-[#0c0f15] text-slate-400 border-[#1e2431] hover:text-slate-200'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        {/* Amplitude */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="param-amp" className="text-xs font-medium text-slate-300">
              Amplituda
            </label>
            <div className="flex items-center gap-1">
              <input
                id="param-amp"
                type="number"
                min={0}
                max={1.5}
                step={0.01}
                value={Number(synth.amplitude.toFixed(2))}
                onChange={(e) => handleManualNumber('amplitude', e.target.value, 0, 1.5)}
                className="w-16 bg-[#0b0d12] border border-[#252c3b] focus:border-amber-500 outline-none rounded px-2 py-0.5 text-right text-xs font-mono tabular-nums text-slate-100"
              />
              <span className="text-[11px] font-mono text-slate-500">gain</span>
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.01}
            value={synth.amplitude}
            onChange={(e) => onChangeSynth({ amplitude: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
          {synth.playbackMode === 'pulse' && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-400">Tempo pulsacji</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="range"
                  min={0.5}
                  max={16}
                  step={0.5}
                  value={synth.pulseRateHz}
                  onChange={(e) => onChangeSynth({ pulseRateHz: parseFloat(e.target.value) })}
                  className="studio-slider w-20"
                />
                <span className="text-[11px] font-mono tabular-nums text-cyan-300 w-12 text-right">
                  {synth.pulseRateHz.toFixed(1)} Hz
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Damping (Stłumienie) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="param-damp" className="text-xs font-medium text-slate-300">
              Stłumienie (tłumienie fali)
            </label>
            <div className="flex items-center gap-1">
              <input
                id="param-damp"
                type="number"
                min={0}
                max={100}
                step={1}
                value={Math.round(synth.damping * 100)}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onChangeSynth({ damping: Math.max(0, Math.min(1, v / 100)) });
                }}
                className="w-16 bg-[#0b0d12] border border-[#252c3b] focus:border-amber-500 outline-none rounded px-2 py-0.5 text-right text-xs font-mono tabular-nums text-slate-100"
              />
              <span className="text-[11px] font-mono text-slate-500">%</span>
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={synth.damping}
            onChange={(e) => onChangeSynth({ damping: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        {/* Responsiveness (Responsywność) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="param-resp" className="text-xs font-medium text-slate-300">
              Responsywność
            </label>
            <div className="flex items-center gap-1">
              <input
                id="param-resp"
                type="number"
                min={5}
                max={100}
                step={1}
                value={Math.round(synth.responsiveness * 100)}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) {
                    onChangeSynth({ responsiveness: Math.max(0.05, Math.min(1, v / 100)) });
                  }
                }}
                className="w-16 bg-[#0b0d12] border border-[#252c3b] focus:border-amber-500 outline-none rounded px-2 py-0.5 text-right text-xs font-mono tabular-nums text-slate-100"
              />
              <span className="text-[11px] font-mono text-slate-500">%</span>
            </div>
          </div>
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.01}
            value={synth.responsiveness}
            onChange={(e) => onChangeSynth({ responsiveness: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>
      </div>
    </div>
  );
};
