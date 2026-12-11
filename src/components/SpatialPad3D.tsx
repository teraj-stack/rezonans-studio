import React, { useRef, useState } from 'react';
import { SpatialParams } from '../types/synth';

interface SpatialPad3DProps {
  spatial: SpatialParams;
  liveOrbitPos?: { x: number; y: number; z: number } | null;
  onChange: (patch: Partial<SpatialParams>) => void;
}

export const SpatialPad3D: React.FC<SpatialPad3DProps> = ({ spatial, liveOrbitPos, onChange }) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const curX = spatial.autoOrbit && liveOrbitPos ? liveOrbitPos.x : spatial.x;
  const curZ = spatial.autoOrbit && liveOrbitPos ? liveOrbitPos.z : spatial.z;

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1; // -1..1
    const nz = ((clientY - rect.top) / rect.height) * 2 - 1; // -1..1
    const x = Math.max(-8, Math.min(8, Number((nx * 8).toFixed(1))));
    const z = Math.max(-8, Math.min(8, Number((nz * 8).toFixed(1))));
    onChange({ x, z, autoOrbit: false });
  };

  // Convert -8..8 meters to 0..100% pad coords
  const dotLeftPct = 50 + (Math.max(-8, Math.min(8, curX)) / 8) * 44;
  const dotTopPct = 50 + (Math.max(-8, Math.min(8, curZ)) / 8) * 44;

  const distance = Math.hypot(curX, spatial.y, curZ);

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
            Przestrzeń 3D i Orbita Pętli
          </h3>
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>Dystans {distance.toFixed(1)} m</span>
            <span aria-hidden="true">·</span>
            <span>{spatial.hrtfEnabled ? 'Binaural HRTF' : 'Stereo Panorama'}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onChange({ autoOrbit: !spatial.autoOrbit })}
          className={`hw-btn px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap shrink-0 ${
            spatial.autoOrbit
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/45'
              : 'bg-[#171b26] text-slate-300 border-[#262d3d] hover:text-white'
          }`}
        >
          {spatial.autoOrbit ? 'Orbita Aktywna' : 'Auto-Orbita'}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[152px_1fr] gap-3.5 items-center">
        {/* Interactive Top-Down Binaural Soundfield Pad */}
        <div
          ref={padRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            updateFromClient(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            updateFromClient(e.clientX, e.clientY);
          }}
          onPointerUp={() => setDragging(false)}
          className="relative w-[152px] h-[152px] mx-auto rounded-full bg-[#090b10] border border-[#242c3b] cursor-crosshair select-none touch-none overflow-hidden"
        >
          {/* Concentric acoustic distance rings */}
          <div className="pointer-events-none absolute inset-[22%] rounded-full border border-slate-700/35" />
          <div className="pointer-events-none absolute inset-[40%] rounded-full border border-slate-700/25" />
          <div className="pointer-events-none absolute left-1/2 top-2 bottom-2 w-px bg-slate-800/70" />
          <div className="pointer-events-none absolute top-1/2 left-2 right-2 h-px bg-slate-800/70" />

          {/* Orbit radius preview */}
          {spatial.autoOrbit && (
            <div
              className="pointer-events-none absolute rounded-full border border-dashed border-cyan-500/40"
              style={{
                width: `${Math.min(92, (spatial.orbitRadius / 8) * 88)}%`,
                height: `${Math.min(92, (spatial.orbitRadius / 8) * 88)}%`,
                left: `${50 - Math.min(92, (spatial.orbitRadius / 8) * 88) / 2}%`,
                top: `${50 - Math.min(92, (spatial.orbitRadius / 8) * 88) / 2}%`,
              }}
            />
          )}

          {/* Cardinal labels */}
          <span className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 text-[9px] font-mono text-slate-500">
            PRZÓD
          </span>
          <span className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[9px] font-mono text-slate-500">
            TYŁ
          </span>
          <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[9px] font-mono text-slate-500">
            L
          </span>
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-mono text-slate-500">
            P
          </span>

          {/* Listener center marker */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full border border-slate-400 bg-[#151923]" />

          {/* Sound Emitter Node */}
          <div
            className="pointer-events-none absolute w-4 h-4 -ml-2 -mt-2 rounded-full bg-cyan-400 border-2 border-[#090b10] shadow-[0_0_12px_rgba(34,211,238,0.75)]"
            style={{
              left: `${dotLeftPct}%`,
              top: `${dotTopPct}%`,
            }}
          />
        </div>

        {/* Manual Spatial Coordinates & Orbit Controls */}
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['x', 'Oś X (L/P)', -8, 8],
                ['y', 'Wys. Y', -5, 5],
                ['z', 'Głębia Z', -8, 8],
              ] as [keyof SpatialParams, string, number, number][]
            ).map(([key, label, min, max]) => (
              <div key={key} className="space-y-1">
                <label className="block text-[10px] text-slate-400 truncate">{label}</label>
                <input
                  type="number"
                  min={min}
                  max={max}
                  step={0.1}
                  value={Number((spatial[key] as number).toFixed(1))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) {
                      onChange({ [key]: Math.max(min, Math.min(max, v)) });
                    }
                  }}
                  className="w-full bg-[#0b0d12] border border-[#242b3a] focus:border-cyan-400 outline-none rounded px-2 py-1 text-xs font-mono tabular-nums text-cyan-300"
                />
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Prędkość orbity</span>
              <span className="font-mono tabular-nums text-slate-200">{spatial.orbitSpeed.toFixed(2)} obr/s</span>
            </div>
            <input
              type="range"
              min={0.05}
              max={1.5}
              step={0.01}
              value={spatial.orbitSpeed}
              onChange={(e) => onChange({ orbitSpeed: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Promień przestrzeni</span>
              <span className="font-mono tabular-nums text-slate-200">{spatial.orbitRadius.toFixed(1)} m</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={7.5}
              step={0.1}
              value={spatial.orbitRadius}
              onChange={(e) => onChange({ orbitRadius: parseFloat(e.target.value) })}
              className="studio-slider w-full"
            />
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              onClick={() => onChange({ hrtfEnabled: !spatial.hrtfEnabled })}
              className={`hw-btn px-2.5 py-1 text-[11px] rounded border whitespace-nowrap ${
                spatial.hrtfEnabled
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                  : 'bg-[#0b0d12] text-slate-400 border-[#242b3a]'
              }`}
            >
              Model HRTF 3D: {spatial.hrtfEnabled ? 'Wł.' : 'Wył.'}
            </button>
            <button
              type="button"
              onClick={() => onChange({ x: 0, y: 0, z: -2.0, autoOrbit: false })}
              className="hw-btn px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200 rounded"
            >
              Centruj
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
