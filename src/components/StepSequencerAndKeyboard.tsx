import React, { useEffect, useState } from 'react';
import { PATTERN_PRESETS, midiToFreq, midiToNoteName } from '../data/bassPresets';
import { SequencerStep } from '../types/synth';

interface StepSequencerAndKeyboardProps {
  steps: SequencerStep[];
  currentStep: number;
  bpm: number;
  swing: number;
  isLoopPlaying: boolean;
  activeNotes: Set<number>;
  onChangeSteps: (next: SequencerStep[]) => void;
  onChangeBpm: (bpm: number) => void;
  onChangeSwing: (swing: number) => void;
  onSelectPattern: (patternId: string) => void;
  onNoteDown: (midi: number) => void;
  onNoteUp: (midi: number) => void;
}

const KEYBOARD_MAP: Record<string, number> = {
  z: 0,
  s: 1,
  x: 2,
  d: 3,
  c: 4,
  v: 5,
  g: 6,
  b: 7,
  h: 8,
  n: 9,
  j: 10,
  m: 11,
  q: 12,
  '2': 13,
  w: 14,
  '3': 15,
  e: 16,
  r: 17,
  '5': 18,
  t: 19,
  '6': 20,
  y: 21,
  '7': 22,
  u: 23,
  i: 24,
};

const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

export const StepSequencerAndKeyboard: React.FC<StepSequencerAndKeyboardProps> = ({
  steps,
  currentStep,
  bpm,
  swing,
  isLoopPlaying,
  activeNotes,
  onChangeSteps,
  onChangeBpm,
  onChangeSwing,
  onSelectPattern,
  onNoteDown,
  onNoteUp,
}) => {
  const [selectedStep, setSelectedStep] = useState<number>(0);
  const [baseOctave, setBaseOctave] = useState<number>(1); // C1 (32.7 Hz) - ideal for bass!
  const [activePatternId, setActivePatternId] = useState<string>(PATTERN_PRESETS[0].id);

  // Computer QWERTY keyboard playability
  useEffect(() => {
    const heldKeys = new Set<string>();

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (k in KEYBOARD_MAP && !heldKeys.has(k)) {
        heldKeys.add(k);
        const midi = (baseOctave + 1) * 12 + KEYBOARD_MAP[k];
        onNoteDown(midi);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k in KEYBOARD_MAP && heldKeys.has(k)) {
        heldKeys.delete(k);
        const midi = (baseOctave + 1) * 12 + KEYBOARD_MAP[k];
        onNoteUp(midi);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [baseOctave, onNoteDown, onNoteUp]);

  const toggleStep = (idx: number) => {
    setSelectedStep(idx);
    const next = steps.map((s, i) => (i === idx ? { ...s, active: !s.active } : s));
    onChangeSteps(next);
  };

  const updateStepProp = (idx: number, patch: Partial<SequencerStep>) => {
    onChangeSteps(steps.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const curStepObj = steps[selectedStep] || steps[0];

  // Build 25-key (2 full octaves) range starting at baseOctave
  const baseMidi = (baseOctave + 1) * 12;
  const allKeys = Array.from({ length: 25 }, (_, i) => baseMidi + i);
  const whiteKeys = allKeys.filter((m) => !IS_BLACK[m % 12]);
  const keyHints: Record<number, string> = {};
  Object.entries(KEYBOARD_MAP).forEach(([k, offset]) => {
    keyHints[baseMidi + offset] = k.toUpperCase();
  });

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-4">
      {/* Sequencer Header & Pattern Presets */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Sekwencer Pętli 16-Krokowy i Klawiatura
          </h3>
          <p className="text-[11px] text-slate-400">
            Kliknij pad kroku, aby włączyć dźwięk w pętli, lub graj bezpośrednio na klawiaturze (Z–M, Q–I)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Pattern Preset Selector */}
          <div className="flex items-center gap-1 bg-[#0b0d12] p-1 rounded-md border border-[#1e2430] overflow-x-auto">
            {PATTERN_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setActivePatternId(p.id);
                  onSelectPattern(p.id);
                }}
                className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
                  activePatternId === p.id
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          {/* Manual BPM & Swing */}
          <div className="flex items-center gap-2 font-mono text-xs">
            <label htmlFor="seq-bpm" className="text-[11px] text-slate-400 font-sans">
              BPM
            </label>
            <input
              id="seq-bpm"
              type="number"
              min={45}
              max={200}
              step={1}
              value={bpm}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (!Number.isNaN(v)) onChangeBpm(Math.max(45, Math.min(200, v)));
              }}
              className="w-16 bg-[#0b0d12] border border-[#242b3a] focus:border-amber-500 outline-none rounded px-2 py-1 text-right tabular-nums text-amber-300"
            />
            <label htmlFor="seq-swing" className="text-[11px] text-slate-400 font-sans ml-1">
              Swing
            </label>
            <input
              id="seq-swing"
              type="number"
              min={0}
              max={60}
              step={1}
              value={Math.round(swing * 100)}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) onChangeSwing(Math.max(0, Math.min(0.6, v / 100)));
              }}
              className="w-14 bg-[#0b0d12] border border-[#242b3a] focus:border-amber-500 outline-none rounded px-2 py-1 text-right tabular-nums text-slate-200"
            />
          </div>
        </div>
      </div>

      {/* 16 Tactile Hardware Step Pads */}
      <div className="grid grid-cols-4 sm:grid-cols-8 lg:grid-cols-16 gap-1.5">
        {steps.map((step, idx) => {
          const isCurrent = isLoopPlaying && currentStep === idx;
          const isSelected = selectedStep === idx;
          const isBeatDown = idx % 4 === 0;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => toggleStep(idx)}
              onContextMenu={(e) => {
                e.preventDefault();
                setSelectedStep(idx);
              }}
              className={`hw-btn relative flex flex-col items-center justify-between py-2 px-1 rounded-md border min-h-[62px] select-none ${
                step.active
                  ? isCurrent
                    ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_14px_rgba(245,158,11,0.45)]'
                    : step.accent
                    ? 'bg-amber-500/25 text-amber-200 border-amber-500/55 hover:bg-amber-500/35'
                    : 'bg-[#1c2231] text-slate-100 border-amber-500/35 hover:bg-[#232b3d]'
                  : isCurrent
                  ? 'bg-[#212838] text-slate-200 border-cyan-400/60'
                  : isBeatDown
                  ? 'bg-[#0f131b] text-slate-500 border-[#242c3c] hover:border-[#343f55]'
                  : 'bg-[#0b0e14] text-slate-500 border-[#1b212d] hover:border-[#2c3547]'
              } ${isSelected ? 'ring-1 ring-cyan-400/70' : ''}`}
            >
              {/* Hardware LED bar at top of pad */}
              <span
                className={`w-5 h-1 rounded-xs ${
                  isCurrent
                    ? 'bg-white'
                    : step.active
                    ? step.accent
                      ? 'bg-amber-400'
                      : 'bg-amber-500/70'
                    : 'bg-[#1e2432]'
                }`}
              />
              <span className="text-[11px] font-mono font-semibold tabular-nums">
                {midiToNoteName(step.noteMidi)}
              </span>
              <span className="text-[9px] font-mono tabular-nums opacity-65">
                {String(idx + 1).padStart(2, '0')}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Step Fine Parameter Inspector */}
      {curStepObj && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0b0d12] border border-[#1d2330] rounded-md px-3 py-2 text-xs">
          <div className="flex items-center gap-2 font-mono tabular-nums">
            <span className="text-slate-400">Edycja kroku #{selectedStep + 1}</span>
            <span className="text-amber-300 font-semibold">
              {midiToNoteName(curStepObj.noteMidi)} ({midiToFreq(curStepObj.noteMidi).toFixed(1)} Hz)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Nuta</span>
              <button
                type="button"
                onClick={() =>
                  updateStepProp(selectedStep, { noteMidi: Math.max(24, curStepObj.noteMidi - 1) })
                }
                className="hw-btn px-2 py-0.5 bg-[#151a24] hover:bg-[#1e2534] border border-[#283144] rounded font-mono"
              >
                -1
              </button>
              <button
                type="button"
                onClick={() =>
                  updateStepProp(selectedStep, { noteMidi: Math.min(72, curStepObj.noteMidi + 1) })
                }
                className="hw-btn px-2 py-0.5 bg-[#151a24] hover:bg-[#1e2534] border border-[#283144] rounded font-mono"
              >
                +1
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Dynamika</span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={curStepObj.velocity}
                onChange={(e) =>
                  updateStepProp(selectedStep, { velocity: parseFloat(e.target.value) })
                }
                className="studio-slider w-20"
              />
              <span className="font-mono tabular-nums text-[11px] text-slate-300 w-8">
                {Math.round(curStepObj.velocity * 100)}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Bramka</span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={curStepObj.gate}
                onChange={(e) => updateStepProp(selectedStep, { gate: parseFloat(e.target.value) })}
                className="studio-slider w-20"
              />
            </div>

            <button
              type="button"
              onClick={() => updateStepProp(selectedStep, { accent: !curStepObj.accent })}
              className={`hw-btn px-2.5 py-1 rounded text-[11px] border whitespace-nowrap ${
                curStepObj.accent
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/45'
                  : 'bg-[#151a24] text-slate-400 border-[#252d3e]'
              }`}
            >
              Akcent
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeSteps(steps.map((s) => ({ ...s, active: false })))
              }
              className="hw-btn px-2 py-1 text-[11px] text-slate-400 hover:text-rose-300"
            >
              Wyczyść
            </button>
          </div>
        </div>
      )}

      {/* Playable 2-Octave Hardware Synth Keyboard */}
      <div className="space-y-2 pt-1 border-t border-[#1c222e]">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-300 font-medium">Klawiatura Polifoniczna</span>
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              Zakres: {midiToNoteName(baseMidi)} ({midiToFreq(baseMidi).toFixed(1)} Hz) –{' '}
              {midiToNoteName(baseMidi + 24)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400">Oktawa</span>
            <button
              type="button"
              onClick={() => setBaseOctave((o) => Math.max(0, o - 1))}
              className="hw-btn px-2.5 py-0.5 rounded bg-[#161b26] hover:bg-[#1f2636] border border-[#262e40] text-xs font-mono"
            >
              -
            </button>
            <span className="font-mono tabular-nums text-xs text-amber-300 w-6 text-center">
              C{baseOctave}
            </span>
            <button
              type="button"
              onClick={() => setBaseOctave((o) => Math.min(4, o + 1))}
              className="hw-btn px-2.5 py-0.5 rounded bg-[#161b26] hover:bg-[#1f2636] border border-[#262e40] text-xs font-mono"
            >
              +
            </button>
          </div>
        </div>

        <div className="relative h-[88px] w-full flex select-none touch-none rounded overflow-hidden border border-[#222938] bg-[#090b10]">
          {whiteKeys.map((midi) => {
            const isPressed = activeNotes.has(midi);
            const hasBlackNext = IS_BLACK[(midi + 1) % 12] && midi + 1 <= baseMidi + 24;
            const blackMidi = midi + 1;
            const isBlackPressed = activeNotes.has(blackMidi);

            return (
              <div key={midi} className="relative flex-1 h-full">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    onNoteDown(midi);
                  }}
                  onPointerUp={() => onNoteUp(midi)}
                  onPointerCancel={() => onNoteUp(midi)}
                  className={`w-full h-full border-r border-[#1a202d] flex flex-col justify-end items-center pb-1.5 transition-colors duration-75 ${
                    isPressed
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-[#d8dde8] hover:bg-[#edf0f7] text-slate-600'
                  }`}
                >
                  <span className="text-[9px] font-mono font-semibold leading-none">
                    {midi % 12 === 0 ? midiToNoteName(midi) : keyHints[midi] || ''}
                  </span>
                </button>

                {hasBlackNext && (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      onNoteDown(blackMidi);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      onNoteUp(blackMidi);
                    }}
                    onPointerCancel={() => onNoteUp(blackMidi)}
                    className={`absolute top-0 -right-[32%] w-[64%] h-[58%] z-10 rounded-b border border-[#080a0f] flex flex-col justify-end items-center pb-1 transition-colors duration-75 ${
                      isBlackPressed
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-[#171c26] hover:bg-[#232b3a] text-slate-400'
                    }`}
                  >
                    <span className="text-[8px] font-mono leading-none">
                      {keyHints[blackMidi] || ''}
                    </span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
