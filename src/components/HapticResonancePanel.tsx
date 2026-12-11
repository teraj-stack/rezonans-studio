import React from 'react';
import { HapticConfig, HapticMode, HapticTelemetry } from '../audio/HapticEngine';

interface HapticResonancePanelProps {
  config: HapticConfig;
  telemetry: HapticTelemetry | null;
  onChange: (patch: Partial<HapticConfig>) => void;
  onTestPulse: () => void;
}

const HAPTIC_MODES: { id: HapticMode; label: string }[] = [
  { id: 'resonant', label: 'Rezonans Obudowy' },
  { id: 'transient', label: 'Impuls Ataku' },
  { id: 'continuous', label: 'Ciągły Sub-Bas' },
  { id: 'off', label: 'Wył.' },
];

export const HapticResonancePanel: React.FC<HapticResonancePanelProps> = ({
  config,
  telemetry,
  onChange,
  onTestPulse,
}) => {
  const motorPct = Math.round((telemetry?.motorForce ?? 0) * 100);
  const subPct = Math.round((telemetry?.subBandEnergy ?? 0) * 100);
  const punchPct = Math.round((telemetry?.punchBandEnergy ?? 0) * 100);
  const resonanceMatch = Math.round((telemetry?.chassisResonanceFactor ?? 0) * 100);

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Moduł Haptyczny i Rezonans Obudowy
          </h3>
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>
              Silnik:{' '}
              {telemetry?.vibrateSupported
                ? 'Web Vibration'
                : telemetry?.gamepadConnected
                ? 'Gamepad Rumble'
                : 'Symulacja Obudowy'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400">
              {(telemetry?.dominantSubHz ?? config.chassisFreqHz).toFixed(0)} Hz
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onTestPulse}
          className="hw-btn px-3 py-1.5 text-[11px] font-semibold rounded bg-[#1a202d] hover:bg-amber-500 hover:text-slate-950 text-amber-300 border border-amber-500/35 whitespace-nowrap shrink-0"
        >
          Test Impulsu
        </button>
      </div>

      {/* Mode segmented selector */}
      <div className="flex items-center gap-1 bg-[#0b0d12] p-1 rounded-md border border-[#1e2430] overflow-x-auto">
        {HAPTIC_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onChange({ mode: m.id, enabled: m.id !== 'off' })}
            className={`hw-btn flex-1 px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
              config.mode === m.id
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Live Haptic Telemetry Meters */}
      <div className="grid grid-cols-3 gap-2.5 bg-[#0b0d12] border border-[#1c222e] rounded-md p-2.5">
        <div className="space-y-1">
          <div className="flex justify-between text-[10px] font-mono tabular-nums">
            <span className="text-slate-400">Sub 20-65Hz</span>
            <span className="text-amber-300">{subPct}%</span>
          </div>
          <div className="h-1.5 bg-[#181d29] rounded-xs overflow-hidden">
            <div
              className="h-full bg-amber-500 transition-[width] duration-75"
              style={{ width: `${subPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-[10px] font-mono tabular-nums">
            <span className="text-slate-400">Uderzenie</span>
            <span className="text-cyan-300">{punchPct}%</span>
          </div>
          <div className="h-1.5 bg-[#181d29] rounded-xs overflow-hidden">
            <div
              className="h-full bg-cyan-400 transition-[width] duration-75"
              style={{ width: `${punchPct}%` }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-[10px] font-mono tabular-nums">
            <span className="text-slate-400">Napęd Wibr.</span>
            <span className="text-slate-100">{motorPct}%</span>
          </div>
          <div className="h-1.5 bg-[#181d29] rounded-xs overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-[width] duration-75"
              style={{ width: `${motorPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Sliders & Manual Numeric Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Siła wibracji silnika</span>
            <span className="font-mono tabular-nums text-amber-300">{Math.round(config.intensity * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={config.intensity}
            onChange={(e) => onChange({ intensity: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Rezonans korpusu</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={40}
                max={180}
                step={1}
                value={Math.round(config.chassisFreqHz)}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onChange({ chassisFreqHz: Math.max(40, Math.min(180, v)) });
                }}
                className="w-14 bg-[#0b0d12] border border-[#242b3a] focus:border-amber-500 outline-none rounded px-1.5 py-0.5 text-right text-[11px] font-mono tabular-nums text-amber-300"
              />
              <span className="text-[10px] font-mono text-slate-500">Hz</span>
            </div>
          </div>
          <input
            type="range"
            min={40}
            max={180}
            step={1}
            value={config.chassisFreqHz}
            onChange={(e) => onChange({ chassisFreqHz: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Pasmo sub-basu (odcięcie)</span>
            <span className="font-mono tabular-nums text-slate-200">{config.subCutoffHz} Hz</span>
          </div>
          <input
            type="range"
            min={50}
            max={180}
            step={5}
            value={config.subCutoffHz}
            onChange={(e) => onChange({ subCutoffHz: parseInt(e.target.value, 10) })}
            className="studio-slider w-full"
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300">Próg wyzwalania</span>
            <span className="font-mono tabular-nums text-slate-200">{Math.round(config.threshold * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.05}
            max={0.6}
            step={0.01}
            value={config.threshold}
            onChange={(e) => onChange({ threshold: parseFloat(e.target.value) })}
            className="studio-slider w-full"
          />
        </div>
      </div>

      <div className="flex items-center justify-between pt-1.5 border-t border-[#1c222e] text-[11px] text-slate-400">
        <span>Dopasowanie rezonansu obudowy: <strong className="font-mono tabular-nums text-slate-200">{resonanceMatch}%</strong></span>
        <button
          type="button"
          onClick={() => onChange({ visualChassisShake: !config.visualChassisShake })}
          className={`hw-btn px-2 py-0.5 rounded border text-[11px] ${
            config.visualChassisShake
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
              : 'bg-[#0b0d12] text-slate-400 border-[#242b3a]'
          }`}
        >
          Mikro-drgania panelu: {config.visualChassisShake ? 'Wł.' : 'Wył.'}
        </button>
      </div>
    </div>
  );
};
