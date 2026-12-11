import React, { useEffect, useRef } from 'react';
import { DjEngine, HOT_CUE_COLORS } from '../../dj/DjEngine';
import { MidiCtx, useMidiBinding } from './controls';

/** Large platter: inner top = scratch (vinyl mode), outer rim = pitch bend, SHIFT = search. */
export function JogWheel({ engine, deck, shift, size = 250 }: { engine: DjEngine; deck: 0 | 1; shift: boolean; size?: number }) {
  const platterRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ region: 'top' | 'rim'; angle: number; t: number } | null>(null);
  const shiftRef = useRef(shift);
  shiftRef.current = shift;
  const reg = React.useContext(MidiCtx);

  // MIDI: relative jog (CC 64 ± n) acts on the platter top
  const midiTouch = useRef(0);
  useMidiBinding(`jog-${deck}`, {
    rel: (delta) => {
      if (!midiTouch.current) engine.jogTouch(deck, true, 'top');
      window.clearTimeout(midiTouch.current);
      midiTouch.current = window.setTimeout(() => {
        engine.jogTouch(deck, false, 'top');
        midiTouch.current = 0;
      }, 120);
      engine.jogMove(deck, delta / 128, 0.01, 'top', shiftRef.current);
    },
  });

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const t = engine.decks[deck].track;
      const pos = engine.getPosition(deck);
      const deg = (pos / 1.8) * 360;
      if (platterRef.current) platterRef.current.style.transform = `rotate(${deg}deg)`;
      if (markerRef.current) {
        const rem = t ? t.duration - pos : 0;
        markerRef.current.style.opacity = t && rem < 30 && engine.decks[deck].playing ? (Math.floor(performance.now() / 250) % 2 ? '1' : '0.25') : '1';
      }
      if (ringRef.current && t) {
        const prog = pos / t.duration;
        ringRef.current.style.background = `conic-gradient(#ff9a3c ${prog * 360}deg, rgba(255,255,255,0.06) 0)`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, deck]);

  const geom = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    return { angle: Math.atan2(dy, dx), r: Math.hypot(dx, dy) / (rect.width / 2) };
  };

  const onDown = (e: React.PointerEvent) => {
    if (reg?.learning) {
      reg.setLearnTarget(`jog-${deck}`);
      return;
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const g = geom(e);
    if (g.r > 1.02) return;
    const region = g.r < 0.8 ? 'top' : 'rim';
    drag.current = { region, angle: g.angle, t: performance.now() };
    engine.jogTouch(deck, true, region);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const g = geom(e);
    let da = g.angle - d.angle;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    const now = performance.now();
    const dt = (now - d.t) / 1000;
    d.angle = g.angle;
    d.t = now;
    engine.jogMove(deck, da / (2 * Math.PI), dt, d.region, shiftRef.current);
  };
  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    engine.jogTouch(deck, false, d.region);
    drag.current = null;
  };

  const state = engine.decks[deck];
  const learnCls = reg?.learning ? (reg.learnTarget === `jog-${deck}` ? 'outline outline-2 outline-cyan-400' : 'outline outline-1 outline-dashed outline-cyan-700/60') : '';

  return (
    <div className="relative flex items-center justify-center select-none" style={{ width: size + 24, height: size + 24 }}>
      {/* SEARCH label arc */}
      <span className="absolute left-1 top-6 -rotate-45 text-[8px] font-semibold tracking-widest text-zinc-500 border border-zinc-600 rounded-sm px-1">◀ SEARCH ▶</span>
      <div
        className={`relative rounded-full touch-none cursor-grab active:cursor-grabbing ${learnCls}`}
        style={{
          width: size,
          height: size,
          background: 'radial-gradient(circle at 50% 50%, #1a1b1e 58%, #0c0c0d 59%, #2a2b2f 60%, #111214 70%, #1c1d20 100%)',
          boxShadow: '0 10px 24px rgba(0,0,0,0.7), inset 0 0 0 2px #050505',
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={(e) => engine.jogMove(deck, -e.deltaY / 4000, 0.016, 'rim', shiftRef.current)}
        role="slider"
        aria-label={`Talerz decku ${deck + 1}: środek skrecz, krawędź pitch bend, SHIFT szukanie`}
        aria-valuenow={0}
      >
        {/* knurled rim */}
        <div
          className="absolute inset-[3px] rounded-full pointer-events-none"
          style={{ background: 'repeating-conic-gradient(#2c2d31 0deg 2deg, #151619 2deg 4deg)', mask: 'radial-gradient(circle, transparent 78%, black 79%)', WebkitMask: 'radial-gradient(circle, transparent 78%, black 79%)' }}
        />
        {/* progress ring */}
        <div
          ref={ringRef}
          className="absolute rounded-full pointer-events-none"
          style={{ inset: size * 0.19, mask: 'radial-gradient(circle, transparent 66%, black 67%, black 70%, transparent 71%)', WebkitMask: 'radial-gradient(circle, transparent 66%, black 67%, black 70%, transparent 71%)' }}
        />
        {/* platter top (rotating) */}
        <div
          ref={platterRef}
          className="absolute rounded-full pointer-events-none"
          style={{
            inset: size * 0.2,
            background: 'radial-gradient(circle, #2b2c30 0%, #1a1b1e 30%, #0f1012 31%, #1e1f22 32%, #121315 60%, #c9ccd2 61%, #6b6f76 64%, #1a1b1e 65%)',
          }}
        >
          <div ref={markerRef} className="absolute left-1/2 top-[6%] -translate-x-1/2 w-[3px] h-[18%] rounded bg-[#ff3b30] shadow-[0_0_6px_#ff3b30]" />
          {/* center grille */}
          <div
            className="absolute rounded-full"
            style={{ inset: '34%', background: 'repeating-radial-gradient(circle, #9aa0aa 0 1px, #3a3d43 1px 3px)', opacity: 0.85 }}
          />
          <div className="absolute rounded-full" style={{ inset: '44%', background: 'radial-gradient(circle,#7aa7ff,#2a4fd6)', boxShadow: '0 0 10px #4b7bff' }} />
        </div>
        {/* hot cue dots around rim */}
        {state.track &&
          state.hotCues.map((h, k) =>
            h ? (
              <span
                key={k}
                className="absolute w-1.5 h-1.5 rounded-full pointer-events-none"
                style={{
                  background: HOT_CUE_COLORS[k],
                  left: `calc(50% + ${Math.sin(((h.pos / state.track!.duration) * 360 * Math.PI) / 180) * size * 0.335}px - 3px)`,
                  top: `calc(50% - ${Math.cos(((h.pos / state.track!.duration) * 360 * Math.PI) / 180) * size * 0.335}px - 3px)`,
                }}
              />
            ) : null
          )}
      </div>
      {state.vinyl && (
        <span className="absolute bottom-0 right-2 text-[8px] font-mono text-[#ffb46a] tracking-widest">VINYL</span>
      )}
      {state.adjust !== 'none' && (
        <span className="absolute bottom-0 left-2 text-[8px] font-mono text-cyan-300 tracking-widest animate-pulse">{state.adjust === 'in' ? 'IN ADJ' : 'OUT ADJ'}</span>
      )}
    </div>
  );
}
