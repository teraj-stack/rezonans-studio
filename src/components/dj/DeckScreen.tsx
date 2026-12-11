import React, { useEffect, useRef } from 'react';
import { DjEngine, HOT_CUE_COLORS, shiftedKeyName } from '../../dj/DjEngine';

function fmt(sec: number) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
}

/** Laptop-screen style deck display: zoomed colour waveform + beat grid + overview. */
export function DeckScreen({ engine, deck, zoomSec = 8, tall }: { engine: DjEngine; deck: 0 | 1; zoomSec?: number; tall?: boolean }) {
  const zoomRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const remRef = useRef<HTMLSpanElement>(null);
  const d = engine.decks[deck];
  const accent = deck === 0 ? '#3aa0ff' : '#ff9a3c';

  useEffect(() => {
    let raf = 0;
    let overKey = '';
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const zc = zoomRef.current;
      const oc = overRef.current;
      if (!zc || !oc) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const c of [zc, oc]) {
        const w = Math.round(c.clientWidth * dpr);
        const h = Math.round(c.clientHeight * dpr);
        if (c.width !== w || c.height !== h) {
          c.width = w;
          c.height = h;
          overKey = '';
        }
      }
      const st = engine.decks[deck];
      const t = st.track;
      const pos = engine.getPosition(deck);
      const g = zc.getContext('2d')!;
      const W = zc.width;
      const H = zc.height;
      g.fillStyle = '#07080a';
      g.fillRect(0, 0, W, H);
      if (timeRef.current) timeRef.current.textContent = t ? fmt(pos) : '--:--.-';
      if (remRef.current) remRef.current.textContent = t ? `-${fmt(t.duration - pos)}` : '--:--.-';
      if (!t) {
        g.fillStyle = '#3f4652';
        g.font = `${12 * dpr}px JetBrains Mono, monospace`;
        g.textAlign = 'center';
        g.fillText('Brak utworu — wybierz z biblioteki i naciśnij LOAD', W / 2, H / 2);
        const og = oc.getContext('2d')!;
        og.fillStyle = '#07080a';
        og.fillRect(0, 0, oc.width, oc.height);
        return;
      }
      const span = zoomSec;
      const t0 = pos - span / 2;
      const pxPerSec = W / span;
      const { low, high, amp, binSec } = t.bands;
      const mid = H / 2;
      // loop region
      if (st.loop.in !== null) {
        const x0 = (st.loop.in - t0) * pxPerSec;
        const x1 = st.loop.out !== null ? (st.loop.out - t0) * pxPerSec : x0 + 2;
        g.fillStyle = st.loop.active ? 'rgba(255,154,60,0.22)' : 'rgba(255,255,255,0.08)';
        g.fillRect(x0, 0, Math.max(2, x1 - x0), H);
      }
      // waveform
      for (let x = 0; x < W; x++) {
        const sec = t0 + x / pxPerSec;
        if (sec < 0 || sec >= t.duration) continue;
        const b = Math.floor(sec / binSec);
        const a = amp[b] ?? 0;
        const lo = Math.min(1, (low[b] ?? 0) * 5);
        const hi = Math.min(1, (high[b] ?? 0) * 7);
        const hh = a * (H * 0.46);
        const r = Math.round(40 + hi * 215);
        const gg = Math.round(90 + hi * 150);
        const bl = Math.round(180 + lo * 75);
        g.fillStyle = sec < pos ? `rgba(${r},${gg},${bl},0.45)` : `rgb(${r},${gg},${bl})`;
        g.fillRect(x, mid - hh, 1, hh * 2);
        // bass core
        const lh = lo * H * 0.3;
        g.fillStyle = sec < pos ? 'rgba(30,60,200,0.5)' : 'rgba(30,70,255,0.85)';
        g.fillRect(x, mid - lh, 1, lh * 2);
      }
      // beat grid
      const bl = 60 / t.bpm;
      const kStart = Math.ceil((t0 - t.firstBeat) / bl);
      for (let k = kStart; ; k++) {
        const sec = t.firstBeat + k * bl;
        const x = (sec - t0) * pxPerSec;
        if (x > W) break;
        const down = ((k % 4) + 4) % 4 === 0;
        g.fillStyle = down ? 'rgba(255,60,60,0.9)' : 'rgba(255,255,255,0.35)';
        g.fillRect(Math.round(x), 0, down ? 2 : 1, down ? H : H * 0.12);
        if (!down) g.fillRect(Math.round(x), H * 0.88, 1, H * 0.12);
      }
      // cue + hot cues
      const mark = (sec: number, color: string, label?: string) => {
        const x = (sec - t0) * pxPerSec;
        if (x < -10 || x > W + 10) return;
        g.fillStyle = color;
        g.fillRect(Math.round(x), 0, 2 * dpr, H);
        g.beginPath();
        g.moveTo(x - 6 * dpr, 0);
        g.lineTo(x + 6 * dpr, 0);
        g.lineTo(x, 8 * dpr);
        g.fill();
        if (label) {
          g.font = `bold ${9 * dpr}px JetBrains Mono, monospace`;
          g.fillText(label, x + 4 * dpr, H - 4 * dpr);
        }
      };
      mark(st.cuePoint, '#ff9a3c', 'CUE');
      st.hotCues.forEach((h, k) => h && mark(h.pos, HOT_CUE_COLORS[k], String.fromCharCode(65 + k)));
      // playhead
      g.fillStyle = '#ffffff';
      g.fillRect(W / 2 - dpr, 0, 2 * dpr, H);

      // ---- overview (cached unless size/track changes)
      const og = oc.getContext('2d')!;
      const OW = oc.width;
      const OH = oc.height;
      const key = `${t.id}-${OW}-${OH}`;
      if (key !== overKey) {
        overKey = key;
        (oc as HTMLCanvasElement & { _bg?: ImageData })._bg = undefined;
        og.fillStyle = '#07080a';
        og.fillRect(0, 0, OW, OH);
        const p = t.peaks;
        for (let x = 0; x < OW; x++) {
          const v = p[Math.floor((x / OW) * p.length)] ?? 0;
          const h = v * OH * 0.9;
          og.fillStyle = '#8fa3bf';
          og.fillRect(x, OH / 2 - h / 2, 1, h);
        }
        (oc as HTMLCanvasElement & { _bg?: ImageData })._bg = og.getImageData(0, 0, OW, OH);
      } else {
        const bg = (oc as HTMLCanvasElement & { _bg?: ImageData })._bg;
        if (bg) og.putImageData(bg, 0, 0);
      }
      const px = (pos / t.duration) * OW;
      og.fillStyle = 'rgba(0,0,0,0.55)';
      og.fillRect(0, 0, px, OH);
      if (st.loop.in !== null && st.loop.out !== null) {
        og.fillStyle = st.loop.active ? 'rgba(255,154,60,0.45)' : 'rgba(255,255,255,0.2)';
        og.fillRect((st.loop.in / t.duration) * OW, 0, Math.max(2, ((st.loop.out - st.loop.in) / t.duration) * OW), OH);
      }
      st.hotCues.forEach((h, k) => {
        if (!h) return;
        og.fillStyle = HOT_CUE_COLORS[k];
        og.fillRect((h.pos / t.duration) * OW, 0, 2 * dpr, OH);
      });
      og.fillStyle = '#ff9a3c';
      og.fillRect((st.cuePoint / t.duration) * OW, 0, 2 * dpr, OH * 0.35);
      og.fillStyle = '#ffffff';
      og.fillRect(px, 0, 2 * dpr, OH);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [engine, deck, zoomSec]);

  const t = d.track;
  const isMaster = engine.getMasterIndex() === deck && !!t;
  const bpm = engine.effectiveBpm(deck);

  return (
    <div className="bg-[#0b0c0f] border border-[#22252c] rounded-md overflow-hidden flex flex-col">
      <div className="flex items-center gap-2 px-2 py-1 border-b border-[#1a1d23] text-[11px]">
        <span className="font-mono font-bold px-1.5 rounded-sm text-black" style={{ background: accent }}>
          {deck + 1}
        </span>
        <span className="truncate text-zinc-100 font-semibold flex-1 min-w-0">{t ? t.title : '—'}</span>
        {isMaster && <span className="text-[9px] font-bold text-black bg-[#ff9a3c] px-1 rounded-sm">MASTER</span>}
        {d.sync && <span className="text-[9px] font-bold text-[#ffb46a] border border-[#ff9a3c] px-1 rounded-sm">SYNC</span>}
        <button
          type="button"
          onClick={() => engine.toggleMasterTempo(deck)}
          className={`text-[9px] font-bold px-1 rounded-sm border ${d.masterTempo ? 'text-cyan-300 border-cyan-400' : 'text-zinc-500 border-zinc-700'}`}
          title="MASTER TEMPO / Key Lock — zmiana tempa bez zmiany tonacji"
        >
          KEY LOCK
        </button>
        <button
          type="button"
          onClick={() => engine.toggleVinyl(deck)}
          className={`text-[9px] font-bold px-1 rounded-sm border ${d.vinyl ? 'text-[#ffb46a] border-[#ff9a3c]' : 'text-zinc-500 border-zinc-700'}`}
          title="Tryb VINYL: dotknięcie górnej części talerza = skrecz"
        >
          VINYL
        </button>
      </div>
      <canvas ref={zoomRef} className={`w-full ${tall ? 'h-[120px]' : 'h-[84px]'} block`} />
      <canvas
        ref={overRef}
        className="w-full h-[26px] block cursor-pointer border-t border-[#1a1d23]"
        onPointerDown={(e) => {
          if (!t) return;
          const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
          engine.seek(deck, ((e.clientX - r.left) / r.width) * t.duration);
        }}
        title="Kliknij, aby przewinąć"
      />
      <div className="grid grid-cols-5 gap-1 px-2 py-1 text-[10px] font-mono tabular-nums border-t border-[#1a1d23]">
        <div>
          <div className="text-zinc-500 text-[8px]">BPM</div>
          <div className="text-zinc-100 text-[13px] font-bold">{t ? bpm.toFixed(1) : '---.-'}</div>
        </div>
        <div>
          <div className="text-zinc-500 text-[8px]">TEMPO ±{d.tempoRange === 100 ? 'WIDE' : d.tempoRange}%</div>
          <div className={d.tempoPct === 0 ? 'text-zinc-300' : 'text-[#ffb46a]'}>{(d.tempoPct >= 0 ? '+' : '') + d.tempoPct.toFixed(2)}%</div>
        </div>
        <div>
          <div className="text-zinc-500 text-[8px]">KEY</div>
          <div className={d.keyShift ? 'text-cyan-300' : 'text-zinc-300'}>
            {t ? shiftedKeyName(t.key, d.keyShift) : '—'}
            {d.keyShift ? ` (${d.keyShift > 0 ? '+' : ''}${d.keyShift})` : ''}
          </div>
        </div>
        <div>
          <div className="text-zinc-500 text-[8px]">CZAS</div>
          <span ref={timeRef} className="text-zinc-200" />
        </div>
        <div>
          <div className="text-zinc-500 text-[8px]">POZOSTAŁO</div>
          <span ref={remRef} className="text-zinc-200" />
        </div>
      </div>
    </div>
  );
}

/** LED level meters (imperative, rAF-driven). */
export function LevelMeter({ engine, source, segments = 9 }: { engine: DjEngine; source: 'ch0' | 'ch1' | 'mL' | 'mR'; segments?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    let hold = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const el = ref.current;
      if (!el) return;
      const lv = engine.getLevels();
      const v = source === 'ch0' ? lv.ch[0] : source === 'ch1' ? lv.ch[1] : source === 'mL' ? lv.master[0] : lv.master[1];
      const dbv = 20 * Math.log10(Math.max(1e-5, v));
      const n = Math.max(0, Math.min(1, (dbv + 36) / 36));
      hold = Math.max(n, hold - 0.02);
      const lit = Math.round(hold * segments);
      const kids = el.children;
      for (let k = 0; k < kids.length; k++) {
        const idx = segments - 1 - k;
        (kids[k] as HTMLElement).style.opacity = idx < lit ? '1' : '0.13';
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, source, segments]);
  return (
    <div ref={ref} className="flex flex-col gap-[3px]" aria-hidden="true">
      {Array.from({ length: segments }).map((_, k) => {
        const idx = segments - 1 - k;
        const color = idx >= segments - 1 ? '#ff3b30' : idx >= segments - 3 ? '#ffb020' : '#39e36b';
        return <div key={k} className="w-[6px] h-[7px] rounded-[1px]" style={{ background: color, boxShadow: `0 0 4px ${color}` }} />;
      })}
    </div>
  );
}
