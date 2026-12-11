import React, { useCallback, useEffect, useRef, useState } from 'react';
import { freqToMidi, midiToNoteName } from '../data/bassPresets';

export interface MembranePadConfig {
  id: string;
  keyHint: string;
  name: string;
  subtitle: string;
  freqHz: number;
  baseDecay: number;
  basePunch: number;
}

export const MEMBRANE_PADS: MembranePadConfig[] = [
  {
    id: 'pad-grom',
    keyHint: '1',
    name: 'Grom Sub',
    subtitle: 'Sejsmiczna membrana',
    freqHz: 34.65, // C#1
    baseDecay: 1.05,
    basePunch: 0.82,
  },
  {
    id: 'pad-beben',
    keyHint: '2',
    name: 'Wielki Bęben',
    subtitle: 'Głębokie uderzenie',
    freqHz: 41.2, // E1
    baseDecay: 0.92,
    basePunch: 0.88,
  },
  {
    id: 'pad-kociol-niski',
    keyHint: '3',
    name: 'Kocioł Basowy',
    subtitle: 'Rezonans kotła',
    freqHz: 49.0, // G1
    baseDecay: 0.86,
    basePunch: 0.72,
  },
  {
    id: 'pad-taiko',
    keyHint: '4',
    name: 'Taiko Wielki',
    subtitle: 'Napięta skóra',
    freqHz: 55.0, // A1
    baseDecay: 0.78,
    basePunch: 0.94,
  },
  {
    id: 'pad-sub808',
    keyHint: '5',
    name: 'Sub-808 Impuls',
    subtitle: 'Krótki mocny bas',
    freqHz: 61.74, // B1
    baseDecay: 0.62,
    basePunch: 0.9,
  },
  {
    id: 'pad-tom-niski',
    keyHint: '6',
    name: 'Membrana Tom',
    subtitle: 'Ciepły korpus',
    freqHz: 73.42, // D2
    baseDecay: 0.68,
    basePunch: 0.76,
  },
  {
    id: 'pad-tlumiony',
    keyHint: '7',
    name: 'Kocioł Tłumiony',
    subtitle: 'Szybki atak',
    freqHz: 87.31, // F2
    baseDecay: 0.44,
    basePunch: 0.84,
  },
  {
    id: 'pad-obrecz',
    keyHint: '8',
    name: 'Alikwot Obręczy',
    subtitle: 'Wyrazisty ton',
    freqHz: 110.0, // A2
    baseDecay: 0.4,
    basePunch: 0.7,
  },
];

interface PadStrikeEvent {
  pad: MembranePadConfig;
  velocity: number;
  decaySec: number;
  punch: number;
  edgeRatio: number;
}

interface MembraneDrumPadsProps {
  onStrike: (ev: PadStrikeEvent) => void;
}

type DecayPreset = 'short' | 'medium' | 'huge';

const DECAY_MULTIPLIERS: Record<DecayPreset, { label: string; mult: number }> = {
  short: { label: 'Krótki', mult: 0.55 },
  medium: { label: 'Średni', mult: 1.0 },
  huge: { label: 'Ogromna Membrana', mult: 1.65 },
};

interface ActiveRipple {
  id: number;
  xPct: number;
  yPct: number;
  velocity: number;
}

export const MembraneDrumPads: React.FC<MembraneDrumPadsProps> = ({ onStrike }) => {
  const [decayPreset, setDecayPreset] = useState<DecayPreset>('medium');
  const [punchScale, setPunchScale] = useState<number>(0.85);
  const [pressedPads, setPressedPads] = useState<Record<string, boolean>>({});
  const [ripples, setRipples] = useState<Record<string, ActiveRipple[]>>({});
  const [lastHitInfo, setLastHitInfo] = useState<{
    name: string;
    freqHz: number;
    velPct: number;
  } | null>(null);

  const rippleIdRef = useRef(0);
  const onStrikeRef = useRef(onStrike);
  onStrikeRef.current = onStrike;

  const firePad = useCallback(
    (pad: MembranePadConfig, xPct = 50, yPct = 50) => {
      // Striking closer to center gives deeper, stronger velocity; closer to edge adds crisp overtones
      const dx = (xPct - 50) / 50;
      const dy = (yPct - 50) / 50;
      const distFromCenter = Math.min(1, Math.hypot(dx, dy));
      const velocity = Math.max(0.68, Math.min(1.0, 1.0 - distFromCenter * 0.24));
      const edgeRatio = Math.min(0.85, distFromCenter * 0.72);

      const decaySec = pad.baseDecay * DECAY_MULTIPLIERS[decayPreset].mult;
      const punch = Math.min(1, pad.basePunch * punchScale);

      onStrikeRef.current({
        pad,
        velocity,
        decaySec,
        punch,
        edgeRatio,
      });

      setLastHitInfo({
        name: pad.name,
        freqHz: pad.freqHz,
        velPct: Math.round(velocity * 100),
      });

      // Visual press illumination
      setPressedPads((prev) => ({ ...prev, [pad.id]: true }));
      window.setTimeout(() => {
        setPressedPads((prev) => ({ ...prev, [pad.id]: false }));
      }, 150);

      // Expanding drumhead shockwave ripple inside the tapped button
      const rid = ++rippleIdRef.current;
      setRipples((prev) => ({
        ...prev,
        [pad.id]: [...(prev[pad.id] || []).slice(-2), { id: rid, xPct, yPct, velocity }],
      }));
      window.setTimeout(() => {
        setRipples((prev) => ({
          ...prev,
          [pad.id]: (prev[pad.id] || []).filter((r) => r.id !== rid),
        }));
      }, 520);
    },
    [decayPreset, punchScale]
  );

  // Keyboard 1–8 instant percussion drumming
  useEffect(() => {
    const held = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const pad = MEMBRANE_PADS.find((p) => p.keyHint === e.key);
      if (pad && !held.has(e.key)) {
        held.add(e.key);
        firePad(pad, 50, 50);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      held.delete(e.key);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [firePad]);

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Pady Wielkiej Membrany (Uderzenia Bębna)
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span>Stukaj w duże pady ekranowe lub naciskaj klawisze 1–8</span>
            {lastHitInfo && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-amber-400">
                  {lastHitInfo.name} · {lastHitInfo.freqHz.toFixed(1)} Hz · {lastHitInfo.velPct}%
                </span>
              </>
            )}
          </div>
        </div>

        {/* Drumhead Decay & Punch Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 bg-[#0b0d12] p-1 rounded-md border border-[#1e2430]">
            {(Object.keys(DECAY_MULTIPLIERS) as DecayPreset[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setDecayPreset(key)}
                className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
                  decayPreset === key
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {DECAY_MULTIPLIERS[key].label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-400 whitespace-nowrap">Siła uderzenia</span>
            <input
              type="range"
              min={0.25}
              max={1.15}
              step={0.05}
              value={punchScale}
              onChange={(e) => setPunchScale(parseFloat(e.target.value))}
              className="studio-slider w-20"
            />
            <span className="font-mono tabular-nums text-[11px] text-amber-300 w-9 text-right">
              {Math.round(punchScale * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* 8 Oversized, Easy-to-Hit Tactile Membrane Drum Pads */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        {MEMBRANE_PADS.map((pad) => {
          const isHit = Boolean(pressedPads[pad.id]);
          const noteName = midiToNoteName(freqToMidi(pad.freqHz));
          const padRipples = ripples[pad.id] || [];

          return (
            <button
              key={pad.id}
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const xPct = Math.max(5, Math.min(95, ((e.clientX - rect.left) / rect.width) * 100));
                const yPct = Math.max(5, Math.min(95, ((e.clientY - rect.top) / rect.height) * 100));
                firePad(pad, xPct, yPct);
              }}
              className={`relative overflow-hidden touch-manipulation select-none rounded-lg border text-left p-3.5 sm:p-4 min-h-[108px] sm:min-h-[124px] flex flex-col justify-between transition-transform duration-100 ease-out focus-visible:outline-2 focus-visible:outline-amber-400 ${
                isHit
                  ? 'scale-[0.96] bg-[#1e1912] border-amber-400 shadow-[inset_0_0_28px_rgba(245,158,11,0.28),0_0_18px_rgba(245,158,11,0.22)]'
                  : 'bg-[#0c0f16] hover:bg-[#121722] border-[#252d3e] hover:border-[#3b4761]'
              }`}
            >
              {/* Concentric membrane target rings (subtle drumhead graphic) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-20"
              >
                <div
                  className={`w-24 h-24 rounded-full border transition-transform duration-150 ${
                    isHit ? 'border-amber-400 scale-110' : 'border-slate-600 scale-100'
                  }`}
                />
                <div
                  className={`absolute w-12 h-12 rounded-full border transition-transform duration-150 ${
                    isHit ? 'border-amber-300 scale-115' : 'border-slate-700 scale-100'
                  }`}
                />
              </div>

              {/* Expanding impact shockwaves on tap */}
              {padRipples.map((r) => (
                <span
                  key={r.id}
                  aria-hidden="true"
                  className="pointer-events-none absolute w-10 h-10 -ml-5 -mt-5 rounded-full border-2 border-amber-400/80 animate-[ping_480ms_cubic-bezier(0.16,1,0.3,1)_1]"
                  style={{ left: `${r.xPct}%`, top: `${r.yPct}%` }}
                />
              ))}

              {/* Top row: LED strike bar + key shortcut */}
              <div className="relative z-10 flex items-center justify-between gap-2 w-full">
                <span
                  className={`h-1.5 w-8 rounded-xs transition-colors duration-100 ${
                    isHit ? 'bg-amber-400' : 'bg-[#252e40]'
                  }`}
                />
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  [{pad.keyHint}]
                </span>
              </div>

              {/* Center/Bottom: Bold readable pad label & exact Hz/Note */}
              <div className="relative z-10 space-y-0.5 pt-2">
                <div
                  className={`text-sm sm:text-[15px] font-semibold leading-tight font-[var(--font-display)] ${
                    isHit ? 'text-amber-200' : 'text-slate-100'
                  }`}
                >
                  {pad.name}
                </div>
                <div className="text-[11px] text-slate-400 truncate">{pad.subtitle}</div>
                <div className="flex items-center gap-1.5 pt-1 text-[11px] font-mono tabular-nums">
                  <span className={isHit ? 'text-amber-300 font-semibold' : 'text-amber-400/90'}>
                    {pad.freqHz.toFixed(1)} Hz
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-400">{noteName}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
