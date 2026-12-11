/**
 * Hardware-styled controls for the DJ controller tab, plus a tiny Web MIDI
 * "learn" registry so any physical controller can drive the on-screen one.
 */
import React, { createContext, useContext, useEffect, useRef } from 'react';

// ------------------------------------------------------------------ MIDI learn
export type MidiHandlers = {
  button?: (down: boolean) => void;
  value?: (v01: number) => void;
  rel?: (delta: number) => void;
};

export interface MidiRegistry {
  handlers: Map<string, MidiHandlers>;
  learning: boolean;
  learnTarget: string | null;
  setLearnTarget: (id: string) => void;
  mapped: Set<string>;
}

export const MidiCtx = createContext<MidiRegistry | null>(null);

export function useMidiBinding(id: string | undefined, h: MidiHandlers) {
  const reg = useContext(MidiCtx);
  const ref = useRef(h);
  ref.current = h;
  useEffect(() => {
    if (!reg || !id) return;
    const proxy: MidiHandlers = {};
    if (ref.current.button) proxy.button = (d) => ref.current.button?.(d);
    if (ref.current.value) proxy.value = (v) => ref.current.value?.(v);
    if (ref.current.rel) proxy.rel = (d) => ref.current.rel?.(d);
    reg.handlers.set(id, proxy);
    return () => {
      reg.handlers.delete(id);
    };
  }, [reg, id]);
  return reg;
}

function learnProps(reg: MidiRegistry | null, id?: string) {
  if (!reg || !id) return { className: '', onPointerDownCapture: undefined };
  const isTarget = reg.learning && reg.learnTarget === id;
  const isMapped = reg.learning && reg.mapped.has(id);
  return {
    className: reg.learning ? (isTarget ? 'outline outline-2 outline-cyan-400 outline-offset-2' : isMapped ? 'outline outline-1 outline-emerald-500/70 outline-offset-2' : 'outline outline-1 outline-dashed outline-cyan-700/60 outline-offset-2') : '',
    onPointerDownCapture: reg.learning ? () => reg.setLearnTarget(id) : undefined,
  };
}

// ------------------------------------------------------------------ Knob
interface KnobProps {
  value: number;
  min: number;
  max: number;
  def: number;
  onChange: (v: number) => void;
  label?: string;
  size?: number;
  minLabel?: string;
  maxLabel?: string;
  midiId?: string;
  bipolar?: boolean;
  big?: boolean;
  title?: string;
}

export function Knob({ value, min, max, def, onChange, label, size = 40, minLabel, maxLabel, midiId, bipolar, big, title }: KnobProps) {
  const reg = useMidiBinding(midiId, { value: (v) => onChange(min + v * (max - min)) });
  const drag = useRef<{ y: number; v: number } | null>(null);
  const norm = (value - min) / (max - min);
  const angle = -135 + norm * 270;
  const lp = learnProps(reg, midiId);

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, v: value };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const dy = drag.current.y - e.clientY;
    const fine = e.shiftKey ? 0.25 : 1;
    const nv = Math.max(min, Math.min(max, drag.current.v + (dy / 160) * (max - min) * fine));
    onChange(nv);
  };
  const onUp = () => (drag.current = null);
  const r = size / 2;
  const arcR = r + 4;
  const polar = (a: number, rr: number) => {
    const rad = ((a - 90) * Math.PI) / 180;
    return [r + 6 + rr * Math.cos(rad), r + 6 + rr * Math.sin(rad)];
  };
  const arc = (a0: number, a1: number) => {
    const [x0, y0] = polar(a0, arcR);
    const [x1, y1] = polar(a1, arcR);
    const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
    return `M ${x0} ${y0} A ${arcR} ${arcR} 0 ${large} ${a1 > a0 ? 1 : 0} ${x1} ${y1}`;
  };
  const fromA = bipolar ? 0 : -135;

  return (
    <div className={`flex flex-col items-center select-none ${lp.className}`} onPointerDownCapture={lp.onPointerDownCapture} title={title}>
      {label && <span className="text-[9px] font-semibold tracking-wider text-zinc-300 uppercase mb-0.5 whitespace-nowrap">{label}</span>}
      <svg
        width={size + 12}
        height={size + 12}
        className="cursor-ns-resize touch-none"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => onChange(def)}
        onWheel={(e) => onChange(Math.max(min, Math.min(max, value - Math.sign(e.deltaY) * (max - min) * 0.03)))}
        role="slider"
        aria-label={label || title}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(2))}
      >
        <path d={arc(-135, 135)} stroke="#2a2d33" strokeWidth={2} fill="none" />
        {Math.abs(angle - fromA) > 0.5 && <path d={arc(Math.min(fromA, angle), Math.max(fromA, angle))} stroke="#f28c28" strokeWidth={2} fill="none" />}
        <circle cx={r + 6} cy={r + 6} r={r} fill={big ? 'url(#knobSilver)' : 'url(#knobBlack)'} stroke="#0a0a0b" strokeWidth={1.5} />
        <circle cx={r + 6} cy={r + 6} r={r * 0.72} fill={big ? '#2b2d31' : '#1b1c1f'} stroke={big ? '#c9ccd2' : '#2d2f34'} strokeWidth={big ? 2 : 1} />
        <line
          x1={r + 6}
          y1={r + 6}
          x2={polar(angle, r * 0.95)[0]}
          y2={polar(angle, r * 0.95)[1]}
          stroke="#f4f4f5"
          strokeWidth={2.2}
          strokeLinecap="round"
        />
      </svg>
      {(minLabel || maxLabel) && (
        <div className="flex justify-between w-full text-[8px] text-zinc-500 -mt-1 px-0.5 font-mono">
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
    </div>
  );
}

export function KnobDefs() {
  return (
    <svg width="0" height="0" className="absolute">
      <defs>
        <radialGradient id="knobBlack" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#3a3c42" />
          <stop offset="100%" stopColor="#111214" />
        </radialGradient>
        <radialGradient id="knobSilver" cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#f2f3f5" />
          <stop offset="60%" stopColor="#a9adb5" />
          <stop offset="100%" stopColor="#5b5f66" />
        </radialGradient>
      </defs>
    </svg>
  );
}

// ------------------------------------------------------------------ Faders
interface FaderProps {
  value: number;
  min: number;
  max: number;
  def: number;
  onChange: (v: number) => void;
  length: number;
  invert?: boolean; // top = max when false
  midiId?: string;
  ticks?: number;
  label?: string;
  orientation?: 'v' | 'h';
}

export function Fader({ value, min, max, def, onChange, length, invert, midiId, ticks = 9, label, orientation = 'v' }: FaderProps) {
  const reg = useMidiBinding(midiId, { value: (v) => onChange(min + (invert ? 1 - v : v) * (max - min)) });
  const ref = useRef<HTMLDivElement>(null);
  const lp = learnProps(reg, midiId);
  const vertical = orientation === 'v';
  const norm = Math.max(0, Math.min(1, (value - min) / (max - min)));
  // position from top/left in 0..1
  const posN = vertical ? (invert ? norm : 1 - norm) : invert ? 1 - norm : norm;
  const thumb = vertical ? 30 : 20;

  const setFromPointer = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let p = vertical ? (e.clientY - rect.top - thumb / 2) / (rect.height - thumb) : (e.clientX - rect.left - thumb / 2) / (rect.width - thumb);
    p = Math.max(0, Math.min(1, p));
    const n = vertical ? (invert ? p : 1 - p) : invert ? 1 - p : p;
    onChange(min + n * (max - min));
  };

  return (
    <div className={`flex ${vertical ? 'flex-col' : 'flex-row'} items-center ${lp.className}`} onPointerDownCapture={lp.onPointerDownCapture}>
      {label && <span className="text-[9px] font-semibold tracking-wider text-zinc-300 uppercase mb-1">{label}</span>}
      <div
        ref={ref}
        className="relative touch-none cursor-pointer"
        style={vertical ? { height: length, width: 44 } : { width: length, height: 40 }}
        onPointerDown={(e) => {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          setFromPointer(e);
        }}
        onPointerMove={(e) => e.buttons && setFromPointer(e)}
        onDoubleClick={() => onChange(def)}
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(2))}
      >
        {/* ticks */}
        {Array.from({ length: ticks }).map((_, k) => {
          const p = k / (ticks - 1);
          return vertical ? (
            <React.Fragment key={k}>
              <div className="absolute left-0 w-2 h-px bg-zinc-600" style={{ top: thumb / 2 + p * (length - thumb) }} />
              <div className="absolute right-0 w-2 h-px bg-zinc-600" style={{ top: thumb / 2 + p * (length - thumb) }} />
            </React.Fragment>
          ) : (
            <div key={k} className="absolute top-0 h-1.5 w-px bg-zinc-600" style={{ left: thumb / 2 + p * (length - thumb) }} />
          );
        })}
        {/* slot */}
        <div
          className="absolute bg-black rounded-full shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)]"
          style={vertical ? { left: 19, width: 6, top: 4, bottom: 4 } : { top: 17, height: 6, left: 4, right: 4 }}
        />
        {/* thumb */}
        <div
          className="absolute rounded-[3px] border border-black shadow-[0_3px_6px_rgba(0,0,0,0.7)]"
          style={
            vertical
              ? { left: 4, width: 36, height: thumb, top: posN * (length - thumb), background: 'linear-gradient(#5a5d63,#2a2c30 45%,#e6e7ea 48%,#e6e7ea 52%,#2a2c30 55%,#1d1e21)' }
              : { top: 2, height: 36, width: thumb, left: posN * (length - thumb), background: 'linear-gradient(90deg,#5a5d63,#2a2c30 42%,#e6e7ea 47%,#e6e7ea 53%,#2a2c30 58%,#1d1e21)' }
          }
        />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Buttons
type BtnVariant = 'orange' | 'dark' | 'ringOrange' | 'ringGreen' | 'rect' | 'rectOrange';

interface HwButtonProps {
  variant: BtnVariant;
  size?: number;
  lit?: boolean;
  blink?: boolean;
  label?: React.ReactNode;
  sub?: React.ReactNode;
  top?: React.ReactNode;
  onDown?: () => void;
  onUp?: () => void;
  midiId?: string;
  children?: React.ReactNode;
  title?: string;
  width?: number;
  disabled?: boolean;
}

export function HwButton({ variant, size = 34, lit, blink, label, sub, top, onDown, onUp, midiId, children, title, width, disabled }: HwButtonProps) {
  const reg = useMidiBinding(midiId, { button: (d) => (d ? onDown?.() : onUp?.()) });
  const lp = learnProps(reg, midiId);
  const pressed = useRef(false);
  const handleDown = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pressed.current = true;
    onDown?.();
  };
  const handleUp = () => {
    if (!pressed.current) return;
    pressed.current = false;
    onUp?.();
  };
  let cls = '';
  let style: React.CSSProperties = {};
  const blinkCls = blink ? 'animate-pulse' : '';
  switch (variant) {
    case 'orange':
      cls = `rounded-full border-2 border-black ${lit ? 'bg-[#ff9a3c] shadow-[0_0_14px_rgba(255,140,40,0.9)]' : 'bg-[#e07a2a]/80'}`;
      style = { width: size, height: size };
      break;
    case 'dark':
      cls = `rounded-full border-2 ${lit ? 'border-[#ff9a3c] shadow-[0_0_10px_rgba(255,140,40,0.6)]' : 'border-black'} bg-gradient-to-b from-[#2b2d31] to-[#121315]`;
      style = { width: size, height: size };
      break;
    case 'ringOrange':
      cls = `rounded-full bg-gradient-to-b from-[#2b2d31] to-[#121315] border-[3px] ${lit ? 'border-[#ff9a3c] shadow-[0_0_16px_rgba(255,140,40,0.85)]' : 'border-[#7a4a22]'}`;
      style = { width: size, height: size };
      break;
    case 'ringGreen':
      cls = `rounded-full bg-gradient-to-b from-[#2b2d31] to-[#121315] border-[3px] ${lit ? 'border-[#39e36b] shadow-[0_0_16px_rgba(57,227,107,0.85)]' : 'border-[#1f6b35]'}`;
      style = { width: size, height: size };
      break;
    case 'rect':
      cls = `rounded-[3px] border ${lit ? 'border-[#ff9a3c] text-[#ffb46a] shadow-[0_0_8px_rgba(255,140,40,0.5)]' : 'border-zinc-700 text-zinc-300'} bg-gradient-to-b from-[#26282c] to-[#141517]`;
      style = { width: width ?? size * 1.6, height: size * 0.62 };
      break;
    case 'rectOrange':
      cls = `rounded-[3px] border border-black ${lit ? 'bg-[#ff9a3c] text-black shadow-[0_0_10px_rgba(255,140,40,0.8)]' : 'bg-[#c96a22] text-black/80'}`;
      style = { width: width ?? size * 1.6, height: size * 0.62 };
      break;
  }
  return (
    <div className={`flex flex-col items-center gap-0.5 select-none ${lp.className}`} onPointerDownCapture={lp.onPointerDownCapture}>
      {top && <span className="text-[9px] font-semibold tracking-wider text-zinc-300 uppercase whitespace-nowrap leading-none">{top}</span>}
      <button
        type="button"
        title={title}
        aria-label={typeof label === 'string' ? label : title}
        aria-pressed={lit}
        disabled={disabled}
        className={`hw-btn flex items-center justify-center text-[10px] font-bold uppercase tracking-wide touch-none disabled:opacity-40 ${cls} ${blinkCls}`}
        style={style}
        onPointerDown={handleDown}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        {children ?? label}
      </button>
      {sub && <span className="text-[8px] font-medium tracking-wider text-zinc-500 uppercase whitespace-nowrap leading-none border border-zinc-700 px-1 rounded-[2px]">{sub}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ Performance pad
interface PadProps {
  color: string | null; // LED color or null = off
  dim?: boolean;
  label?: string;
  active?: boolean;
  onDown: () => void;
  onUp: () => void;
  midiId?: string;
}

export function PerfPad({ color, dim, label, active, onDown, onUp, midiId }: PadProps) {
  const reg = useMidiBinding(midiId, { button: (d) => (d ? onDown() : onUp()) });
  const lp = learnProps(reg, midiId);
  const pressed = useRef(false);
  const c = color ?? '#3a2a1c';
  return (
    <div className={lp.className} onPointerDownCapture={lp.onPointerDownCapture}>
      <button
        type="button"
        className="hw-btn relative w-[52px] h-[48px] rounded-[5px] touch-none flex items-end justify-center pb-1 overflow-hidden"
        style={{
          background: active ? c : 'linear-gradient(#24262a,#16171a)',
          border: `2px solid ${color ? c : '#5a3a20'}`,
          boxShadow: color ? `0 0 ${active ? 18 : dim ? 4 : 9}px ${c}${dim ? '55' : 'aa'}, inset 0 0 8px ${c}${dim ? '22' : '55'}` : 'inset 0 1px 2px rgba(255,255,255,0.05)',
          opacity: dim ? 0.75 : 1,
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
          pressed.current = true;
          onDown();
        }}
        onPointerUp={() => {
          if (pressed.current) {
            pressed.current = false;
            onUp();
          }
        }}
        onPointerCancel={() => {
          if (pressed.current) {
            pressed.current = false;
            onUp();
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={label}
      >
        {label && (
          <span className={`text-[8.5px] font-mono font-semibold leading-tight px-0.5 text-center ${active ? 'text-black' : 'text-zinc-200'}`}>{label}</span>
        )}
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ 3-pos switch
export function Switch3<T extends string>({ value, options, onChange, midiId }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; midiId?: string }) {
  const reg = useMidiBinding(midiId, {
    value: (v) => onChange(options[Math.min(options.length - 1, Math.floor(v * options.length))].id),
  });
  const lp = learnProps(reg, midiId);
  return (
    <div className={`flex flex-col items-center ${lp.className}`} onPointerDownCapture={lp.onPointerDownCapture}>
      <div className="flex gap-2 text-[9px] font-semibold text-zinc-300 mb-0.5">
        {options.map((o) => (
          <span key={o.id} className={o.id === value ? 'text-[#ffb46a]' : ''}>
            {o.label}
          </span>
        ))}
      </div>
      <div className="relative flex bg-black rounded-sm p-0.5 border border-zinc-700" role="radiogroup">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={o.id === value}
            aria-label={o.label}
            onClick={() => onChange(o.id)}
            className={`w-5 h-4 rounded-[2px] ${o.id === value ? 'bg-gradient-to-b from-zinc-200 to-zinc-500' : 'bg-transparent'}`}
          />
        ))}
      </div>
    </div>
  );
}
