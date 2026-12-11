import React from 'react';
import { BassPreset, FilterType, SynthParams, WaveformType } from '../types/synth';

interface SynthControlDeckProps {
  synth: SynthParams;
  presets: BassPreset[];
  activePresetId: string;
  onSelectPreset: (preset: BassPreset) => void;
  onChangeSynth: (patch: Partial<SynthParams>) => void;
  onSaveUserPreset: () => void;
}

const WAVES: { id: WaveformType; label: string }[] = [
  { id: 'sine', label: 'Sinus' },
  { id: 'triangle', label: 'Trójkąt' },
  { id: 'sawtooth', label: 'Piła' },
  { id: 'square', label: 'Prostokąt' },
];

const FILTERS: { id: FilterType; label: string }[] = [
  { id: 'lowpass', label: 'Dolnoprzep.' },
  { id: 'bandpass', label: 'Pasmowy' },
  { id: 'highpass', label: 'Górnoprzep.' },
  { id: 'notch', label: 'Notch' },
];

export const SynthControlDeck: React.FC<SynthControlDeckProps> = ({
  synth,
  presets,
  activePresetId,
  onSelectPreset,
  onChangeSynth,
  onSaveUserPreset,
}) => {
  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-4">
      {/* Header + Bass Library Quick Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Panel Syntezatora i Biblioteka Niskich Tonów
          </h3>
          <p className="text-[11px] text-slate-400">
            Klasyczny tor oscylatorów z sub-oktawą, modulacją FM i filtrem rezonansowym
          </p>
        </div>

        <button
          type="button"
          onClick={onSaveUserPreset}
          className="hw-btn px-2.5 py-1 text-[11px] font-medium rounded bg-[#161b26] hover:bg-[#1f2636] text-slate-200 border border-[#263044] whitespace-nowrap shrink-0"
        >
          Zapisz Brzmienie
        </button>
      </div>

      {/* Horizontal Bass Library Preset Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {presets.map((preset) => {
          const active = preset.id === activePresetId;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset)}
              className={`hw-btn text-left px-2.5 py-2 rounded-md border transition-colors ${
                active
                  ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                  : 'bg-[#0b0e14] border-[#1c222f] text-slate-300 hover:border-[#2e384d] hover:text-white'
              }`}
            >
              <div className="text-xs font-medium truncate">{preset.name}</div>
              <div className="text-[10px] font-mono text-slate-400 truncate">{preset.category}</div>
            </button>
          );
        })}
      </div>

      {/* Oscillator 1 + 2 + Sub + FM Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#1c222e]">
        {/* Oscillators column */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-300">Oscylator 1 (Główny)</span>
            <div className="grid grid-cols-4 gap-1 bg-[#0b0d12] p-1 rounded border border-[#1e2430]">
              {WAVES.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onChangeSynth({ osc1Wave: w.id })}
                  className={`hw-btn py-1 text-[10px] font-medium rounded whitespace-nowrap ${
                    synth.osc1Wave === w.id
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-300">Oscylator 2 (Warstwa)</span>
            <div className="grid grid-cols-4 gap-1 bg-[#0b0d12] p-1 rounded border border-[#1e2430]">
              {WAVES.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onChangeSynth({ osc2Wave: w.id })}
                  className={`hw-btn py-1 text-[10px] font-medium rounded whitespace-nowrap ${
                    synth.osc2Wave === w.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Mikser Osc 2</span>
                <span className="font-mono tabular-nums text-slate-200">{Math.round(synth.osc2Mix * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={synth.osc2Mix}
                onChange={(e) => onChangeSynth({ osc2Mix: parseFloat(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Odstrojenie</span>
                <span className="font-mono tabular-nums text-slate-200">{synth.osc2Detune} ct</span>
              </div>
              <input
                type="range"
                min={-50}
                max={50}
                step={1}
                value={synth.osc2Detune}
                onChange={(e) => onChangeSynth({ osc2Detune: parseInt(e.target.value, 10) })}
                className="studio-slider w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Sub-Oscylator</span>
                <span className="font-mono tabular-nums text-amber-300">{Math.round(synth.subLevel * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={synth.subLevel}
                onChange={(e) => onChangeSynth({ subLevel: parseFloat(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-400">Oktawa Sub</span>
                <div className="flex gap-1">
                  {([-1, -2] as (-1 | -2)[]).map((oct) => (
                    <button
                      key={oct}
                      type="button"
                      onClick={() => onChangeSynth({ subOctave: oct })}
                      className={`hw-btn px-2 py-0.5 text-[10px] font-mono rounded border ${
                        synth.subOctave === oct
                          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                          : 'bg-[#0b0d12] text-slate-400 border-[#242b3a]'
                      }`}
                    >
                      {oct} okt
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-between text-[11px] pt-1">
                <span className="text-slate-400">Modulacja FM</span>
                <span className="font-mono tabular-nums text-slate-200">{Math.round(synth.fmAmount * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={synth.fmAmount}
                onChange={(e) => onChangeSynth({ fmAmount: parseFloat(e.target.value) })}
                className="studio-slider w-full"
              />
            </div>
          </div>
        </div>

        {/* Filter & Resonance column */}
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-slate-300">Typ Filtra Rezonansowego</span>
            <div className="grid grid-cols-4 gap-1 bg-[#0b0d12] p-1 rounded border border-[#1e2430]">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onChangeSynth({ filterType: f.id })}
                  className={`hw-btn py-1 text-[10px] font-medium rounded whitespace-nowrap ${
                    synth.filterType === f.id
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Odcięcie Filtra (Cutoff)</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={30}
                  max={12000}
                  step={10}
                  value={Math.round(synth.filterCutoff)}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) onChangeSynth({ filterCutoff: Math.max(30, Math.min(12000, v)) });
                  }}
                  className="w-16 bg-[#0b0d12] border border-[#242b3a] focus:border-amber-500 outline-none rounded px-1.5 py-0.5 text-right text-[11px] font-mono tabular-nums text-amber-300"
                />
                <span className="text-[10px] font-mono text-slate-500">Hz</span>
              </div>
            </div>
            <input
              type="range"
              min={30}
              max={6000}
              step={5}
              value={Math.min(6000, synth.filterCutoff)}
              onChange={(e) => onChangeSynth({ filterCutoff: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Rezonans Filtra (Q)</span>
              <span className="font-mono tabular-nums text-slate-200">{synth.filterResonance.toFixed(1)} Q</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={18}
              step={0.1}
              value={synth.filterResonance}
              onChange={(e) => onChangeSynth({ filterResonance: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Głębia Obwiedni Filtra</span>
              <span className="font-mono tabular-nums text-cyan-300">
                {synth.filterEnvAmount >= 0 ? '+' : ''}
                {Math.round(synth.filterEnvAmount)} Hz
              </span>
            </div>
            <input
              type="range"
              min={-2500}
              max={6000}
              step={25}
              value={synth.filterEnvAmount}
              onChange={(e) => onChangeSynth({ filterEnvAmount: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Szum Transjentu / Powietrze</span>
              <span className="font-mono tabular-nums text-slate-200">{Math.round(synth.noiseLevel * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.4}
              step={0.01}
              value={synth.noiseLevel}
              onChange={(e) => onChangeSynth({ noiseLevel: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
