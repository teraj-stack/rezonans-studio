import React, { useRef, useState } from 'react';
import { EnvelopeParams } from '../types/synth';

interface EnvelopeEditorProps {
  ampEnv: EnvelopeParams;
  filterEnv: EnvelopeParams;
  onChangeAmpEnv: (next: EnvelopeParams) => void;
  onChangeFilterEnv: (next: EnvelopeParams) => void;
}

type DragHandle = 'attack' | 'hold' | 'decay' | 'release' | null;

export const EnvelopeEditor: React.FC<EnvelopeEditorProps> = ({
  ampEnv,
  filterEnv,
  onChangeAmpEnv,
  onChangeFilterEnv,
}) => {
  const [target, setTarget] = useState<'amp' | 'filter'>('amp');
  const [dragging, setDragging] = useState<DragHandle>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const env = target === 'amp' ? ampEnv : filterEnv;
  const setEnv = target === 'amp' ? onChangeAmpEnv : onChangeFilterEnv;

  const W = 420;
  const H = 140;
  const PAD_X = 16;
  const PAD_Y = 14;
  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_Y * 2;

  // Map AHDSR times onto normalized horizontal segments
  const segA = innerW * 0.24;
  const segH = innerW * 0.14;
  const segD = innerW * 0.24;
  const segS = innerW * 0.14;
  const segR = innerW * 0.24;

  const x0 = PAD_X;
  const y0 = PAD_Y + innerH;

  const xA = x0 + Math.min(1, env.attack / 2.0) * segA;
  const yA = PAD_Y;

  const xH = xA + Math.min(1, env.hold / 1.0) * segH;
  const yH = yA;

  const xD = xH + Math.min(1, env.decay / 2.5) * segD;
  const yD = PAD_Y + (1 - env.sustain) * innerH;

  const xS = xD + segS;
  const yS = yD;

  const xR = xS + Math.min(1, env.release / 3.5) * segR;
  const yR = y0;

  // Quadratic curve control points driven by curve parameters (-1..+1)
  const ctrlAX = (x0 + xA) * 0.5;
  const ctrlAY = (y0 + yA) * 0.5 + env.attackCurve * innerH * 0.35;

  const ctrlDX = (xH + xD) * 0.5;
  const ctrlDY = (yH + yD) * 0.5 + env.decayCurve * (yD - yH) * 0.45;

  const ctrlRX = (xS + xR) * 0.5;
  const ctrlRY = (yS + yR) * 0.5 + env.releaseCurve * (yR - yS) * 0.45;

  const pathD = [
    `M ${x0} ${y0}`,
    `Q ${ctrlAX} ${ctrlAY} ${xA} ${yA}`,
    `L ${xH} ${yH}`,
    `Q ${ctrlDX} ${ctrlDY} ${xD} ${yD}`,
    `L ${xS} ${yS}`,
    `Q ${ctrlRX} ${ctrlRY} ${xR} ${yR}`,
  ].join(' ');

  const fillD = `${pathD} L ${xR} ${y0} L ${x0} ${y0} Z`;

  const updateFromPointer = (clientX: number, clientY: number, handle: DragHandle) => {
    if (!svgRef.current || !handle) return;
    const rect = svgRef.current.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const py = ((clientY - rect.top) / rect.height) * H;

    if (handle === 'attack') {
      const nextA = Math.max(0.002, Math.min(2.0, ((px - x0) / segA) * 2.0));
      setEnv({ ...env, attack: Number(nextA.toFixed(3)) });
    } else if (handle === 'hold') {
      const nextH = Math.max(0, Math.min(1.0, ((px - xA) / segH) * 1.0));
      setEnv({ ...env, hold: Number(nextH.toFixed(3)) });
    } else if (handle === 'decay') {
      const nextD = Math.max(0.01, Math.min(2.5, ((px - xH) / segD) * 2.5));
      const nextS = Math.max(0, Math.min(1, 1 - (py - PAD_Y) / innerH));
      setEnv({
        ...env,
        decay: Number(nextD.toFixed(3)),
        sustain: Number(nextS.toFixed(2)),
      });
    } else if (handle === 'release') {
      const nextR = Math.max(0.01, Math.min(3.5, ((px - xS) / segR) * 3.5));
      setEnv({ ...env, release: Number(nextR.toFixed(3)) });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    updateFromPointer(e.clientX, e.clientY, dragging);
  };

  const accentStroke = target === 'amp' ? '#f59e0b' : '#22d3ee';
  const accentFill = target === 'amp' ? 'rgba(245, 158, 11, 0.14)' : 'rgba(34, 211, 238, 0.14)';

  const numericFields: {
    key: keyof EnvelopeParams;
    label: string;
    min: number;
    max: number;
    step: number;
    unit: string;
    scaleDisplay?: number;
  }[] = [
    { key: 'attack', label: 'Atak', min: 2, max: 2000, step: 1, unit: 'ms', scaleDisplay: 1000 },
    { key: 'hold', label: 'Podtrzym.', min: 0, max: 1000, step: 1, unit: 'ms', scaleDisplay: 1000 },
    { key: 'decay', label: 'Opadanie', min: 10, max: 2500, step: 5, unit: 'ms', scaleDisplay: 1000 },
    { key: 'sustain', label: 'Sustain', min: 0, max: 100, step: 1, unit: '%', scaleDisplay: 100 },
    { key: 'release', label: 'Wybrzm.', min: 10, max: 3500, step: 5, unit: 'ms', scaleDisplay: 1000 },
  ];

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Edytor Obwiedni AHDSR
          </h3>
          <p className="text-[11px] text-slate-400">
            Przeciągnij punkty na wykresie lub wpisz dokładne wartości
          </p>
        </div>

        <div className="flex items-center gap-1 bg-[#0b0d12] p-1 rounded-md border border-[#1e2430]">
          <button
            type="button"
            onClick={() => setTarget('amp')}
            className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
              target === 'amp'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Amplituda
          </button>
          <button
            type="button"
            onClick={() => setTarget('filter')}
            className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 ${
              target === 'filter'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Filtr
          </button>
        </div>
      </div>

      {/* Interactive SVG Envelope Canvas */}
      <div className="rounded border border-[#1d2330] bg-[#090b10] overflow-hidden touch-none">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[142px] block cursor-crosshair select-none"
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDragging(null)}
          onPointerLeave={() => setDragging(null)}
        >
          {/* Grid lines */}
          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={f}
              x1={PAD_X}
              x2={W - PAD_X}
              y1={PAD_Y + innerH * f}
              y2={PAD_Y + innerH * f}
              stroke="rgba(148,163,184,0.09)"
              strokeDasharray="3 4"
            />
          ))}
          {[xA, xH, xD, xS, xR].map((gx, idx) => (
            <line
              key={idx}
              x1={gx}
              x2={gx}
              y1={PAD_Y}
              y2={y0}
              stroke="rgba(148,163,184,0.12)"
            />
          ))}

          {/* Envelope area & curve */}
          <path d={fillD} fill={accentFill} />
          <path d={pathD} fill="none" stroke={accentStroke} strokeWidth="2.2" strokeLinecap="round" />

          {/* Stage labels */}
          <text x={(x0 + xA) / 2} y={H - 3} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="JetBrains Mono">
            A
          </text>
          <text x={(xA + xH) / 2} y={H - 3} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="JetBrains Mono">
            H
          </text>
          <text x={(xH + xD) / 2} y={H - 3} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="JetBrains Mono">
            D
          </text>
          <text x={(xD + xS) / 2} y={H - 3} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="JetBrains Mono">
            S
          </text>
          <text x={(xS + xR) / 2} y={H - 3} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="JetBrains Mono">
            R
          </text>

          {/* Draggable handles */}
          {(
            [
              { id: 'attack', x: xA, y: yA },
              { id: 'hold', x: xH, y: yH },
              { id: 'decay', x: xD, y: yD },
              { id: 'release', x: xR, y: yR },
            ] as { id: DragHandle; x: number; y: number }[]
          ).map((pt) => (
            <g
              key={pt.id}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging(pt.id);
              }}
              className="cursor-grab active:cursor-grabbing"
            >
              <circle cx={pt.x} cy={pt.y} r={11} fill="transparent" />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={dragging === pt.id ? 6 : 4.8}
                fill="#0b0d11"
                stroke={accentStroke}
                strokeWidth="2.2"
              />
            </g>
          ))}
        </svg>
      </div>

      {/* Exact Manual Parameter Inputs for AHDSR */}
      <div className="grid grid-cols-5 gap-2">
        {numericFields.map((f) => {
          const scale = f.scaleDisplay || 1;
          const displayVal = Math.round((env[f.key] as number) * scale);
          return (
            <div key={f.key} className="space-y-1">
              <label className="block text-[10px] text-slate-400 truncate">{f.label}</label>
              <div className="relative">
                <input
                  type="number"
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  value={displayVal}
                  onChange={(e) => {
                    const num = parseFloat(e.target.value);
                    if (!Number.isNaN(num)) {
                      const clamped = Math.max(f.min, Math.min(f.max, num)) / scale;
                      setEnv({ ...env, [f.key]: clamped });
                    }
                  }}
                  className="w-full bg-[#0b0d12] border border-[#242b3a] focus:border-amber-500 outline-none rounded px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-100 pr-6"
                />
                <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] font-mono text-slate-500">
                  {f.unit}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Curve tension sliders */}
      <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-[#1c222e]">
        {(
          [
            ['attackCurve', 'Krzywa Ataku'],
            ['decayCurve', 'Krzywa Opad.'],
            ['releaseCurve', 'Krzywa Wybrz.'],
          ] as [keyof EnvelopeParams, string][]
        ).map(([key, label]) => (
          <div key={key} className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>{label}</span>
              <span className="font-mono tabular-nums text-slate-300">
                {((env[key] as number) * 100).toFixed(0)}%
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={env[key] as number}
              onChange={(e) => setEnv({ ...env, [key]: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>
        ))}
      </div>
    </div>
  );
};
