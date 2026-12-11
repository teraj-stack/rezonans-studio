import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleDot, Headphones, Keyboard, Mic, Power, Upload, Usb } from 'lucide-react';
import { triggerBlobDownload } from '../../audio/exporters';
import { DjEngine, HOT_CUE_COLORS, padFxLabel, PadMode } from '../../dj/DjEngine';
import { BEAT_FRACTIONS, BEAT_FX_LIST, CFX_MODES, fracLabel } from '../../dj/fxUnits';
import { ONE_SHOT_DEFS, renderOneShot } from '../../dj/loopSynth';
import { buildDemoTracks, trackFromFile } from '../../dj/trackFactory';
import { SequencerStep } from '../../types/synth';
import { AiLoopLab } from './AiLoopLab';
import { buildClassicLibrary, ClassicLoop } from '../../dj/classicLoops';
import { renderLoop } from '../../dj/loopSynth';
import { trackFromLoop } from '../../dj/trackFactory';
import { AiLoop } from '../../dj/loopModel';
import { Fader, HwButton, Knob, KnobDefs, MidiCtx, MidiHandlers, MidiRegistry, PerfPad, Switch3 } from './controls';
import { DeckScreen, LevelMeter } from './DeckScreen';
import { JogWheel } from './JogWheel';

// Singleton: the DJ engine keeps playing while you switch tabs.
let SINGLETON: DjEngine | null = null;
let DEMOS_LOADED = false;
function getEngine() {
  if (!SINGLETON) SINGLETON = new DjEngine();
  return SINGLETON;
}

function useEngineVersion(engine: DjEngine) {
  const [, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const unsub = engine.subscribe(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setV(engine.version);
      });
    });
    return () => {
      unsub();
      cancelAnimationFrame(raf);
    };
  }, [engine]);
}

const BEAT_JUMP = [-1, 1, -2, 2, -4, 4, -8, 8];
const BEAT_LOOPS = [1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32];
const KEY_PADS = [-3, -2, -1, 0, 1, 2, 3, 99];
const KEYBOARD_SEMIS = [0, 2, 4, 5, 7, 9, 11, 12];

// ------------------------------------------------------------------ Deck panel
function DeckPanel({ engine, i, shift, setShift }: { engine: DjEngine; i: 0 | 1; shift: boolean; setShift: (v: boolean) => void }) {
  const d = engine.decks[i];
  const [pressed, setPressed] = useState<Set<number>>(new Set());
  const syncTimer = useRef(0);
  const syncLong = useRef(false);
  const loaded = !!d.track;
  const id = (s: string) => `d${i}-${s}`;

  const padDown = (n: number) => {
    setPressed((p) => new Set(p).add(n));
    const m = d.padMode;
    if (m === 'hotcue') engine.hotCue(i, n, true, shift);
    else if (m === 'keyboard') engine.keyboardPad(i, n, true);
    else if (m === 'padfx1' || m === 'padfx2') engine.padFx(i, m, n, true);
    else if (m === 'beatjump') engine.beatJump(i, BEAT_JUMP[n] * (shift ? 4 : 1));
    else if (m === 'beatloop') engine.beatLoop(i, BEAT_LOOPS[n]);
    else if (m === 'sampler') engine.triggerSampler(i * 8 + n, shift);
    else if (m === 'keyshift') {
      const v = KEY_PADS[n];
      if (v === 99) engine.keySync(i);
      else engine.setKeyShift(i, shift && v !== 0 ? v * 2 : v);
    }
  };
  const padUp = (n: number) => {
    setPressed((p) => {
      const s = new Set(p);
      s.delete(n);
      return s;
    });
    const m = d.padMode;
    if (m === 'hotcue') engine.hotCue(i, n, false, shift);
    else if (m === 'keyboard') engine.keyboardPad(i, n, false);
    else if (m === 'padfx1' || m === 'padfx2') engine.padFx(i, m, n, false);
  };

  const padInfo = (n: number): { color: string | null; label: string; active: boolean; dim?: boolean } => {
    const isP = pressed.has(n);
    switch (d.padMode) {
      case 'hotcue': {
        const h = d.hotCues[n];
        return { color: h ? HOT_CUE_COLORS[n] : null, label: h ? `${String.fromCharCode(65 + n)}${h.loopEnd !== undefined ? ' ⟲' : ''}` : '', active: isP };
      }
      case 'keyboard':
        return { color: '#18c8ff', label: `+${KEYBOARD_SEMIS[n]}`, active: isP || d.keyboardRootPad === n, dim: true };
      case 'padfx1':
      case 'padfx2':
        return { color: d.padMode === 'padfx1' ? '#ff3b5c' : '#ff4bd8', label: padFxLabel(d.padMode, n), active: isP || d.activePads.has(n), dim: true };
      case 'beatjump':
        return { color: '#4b6bff', label: `${BEAT_JUMP[n] < 0 ? '◀' : ''}${Math.abs(BEAT_JUMP[n])}${BEAT_JUMP[n] > 0 ? '▶' : ''}`, active: isP, dim: true };
      case 'beatloop': {
        const len = d.loop.active && d.loop.in !== null && d.loop.out !== null ? (d.loop.out - d.loop.in) / engine.beatLen(i) : -1;
        return { color: '#2fe06b', label: fracLabel(BEAT_LOOPS[n]), active: isP || Math.abs(len - BEAT_LOOPS[n]) < 0.01, dim: true };
      }
      case 'sampler': {
        const s = engine.sampler[i * 8 + n];
        return { color: s ? (s.kind === 'loop' ? '#ff9a3c' : '#b04bff') : null, label: s ? s.name.slice(0, 9) : '', active: isP || engine.samplerPlaying.has(i * 8 + n) };
      }
      case 'keyshift': {
        const v = KEY_PADS[n];
        return { color: '#18c8ff', label: v === 99 ? 'KEY SYNC' : v === 0 ? 'RESET' : `${v > 0 ? '+' : ''}${v}`, active: isP || (v !== 99 && d.keyShift === v), dim: true };
      }
    }
  };

  const modeBtn = (primary: PadMode, secondary: PadMode, label: string, sub: string) => {
    const isP = d.padMode === primary;
    const isS = d.padMode === secondary;
    return (
      <HwButton
        variant="rect"
        size={34}
        width={54}
        lit={isP || isS}
        blink={isS}
        label={label}
        sub={sub}
        midiId={id(`mode-${primary}`)}
        onDown={() => engine.setPadMode(i, shift ? secondary : primary)}
      >
        <span className="text-[8.5px] leading-none">{label}</span>
      </HwButton>
    );
  };

  const rangeLabel = d.tempoRange === 100 ? 'WIDE' : `±${d.tempoRange}%`;
  const atCue = loaded && !d.playing;

  return (
    <div className="flex flex-col gap-2 px-3 pt-3 pb-4">
      {/* top row */}
      <div className="flex items-end justify-between gap-1">
        <HwButton variant="orange" size={34} top="IN" sub="IN ADJ" lit={d.loop.in !== null && !d.loop.active} blink={d.adjust === 'in'} midiId={id('in')} onDown={() => engine.loopIn(i, shift)} title="Loop IN (SHIFT: regulacja punktu IN talerzem)" />
        <HwButton variant="orange" size={34} top="OUT" sub="OUT ADJ" lit={d.loop.active} blink={d.adjust === 'out'} midiId={id('out')} onDown={() => engine.loopOut(i, shift)} title="Loop OUT (SHIFT: regulacja punktu OUT)" />
        <HwButton variant="dark" size={28} top="4 BEAT/EXIT" sub="ACTIVE" lit={d.loop.active} midiId={id('exit')} onDown={() => engine.loopExitOr4Beat(i, shift)} title="Auto pętla 4 beat / wyjście z pętli (SHIFT: reloop)" />
        <div className="flex flex-col items-center">
          <span className="text-[9px] font-semibold tracking-wider text-zinc-300 leading-none mb-0.5">CUE/LOOP CALL</span>
          <div className="flex items-center gap-1">
            <HwButton variant="dark" size={22} sub="DEL" midiId={id('call-l')} onDown={() => engine.loopCall(i, -1, shift)} title="Pętla ½ / poprzedni cue (SHIFT: usuń pętlę)">
              <span className="text-[8px] text-zinc-300">◀</span>
            </HwButton>
            <span className={`text-[8px] font-bold px-1 rounded-sm mb-3 ${d.loop.active ? 'bg-[#ff9a3c] text-black' : 'bg-zinc-700 text-zinc-300'}`}>LOOP</span>
            <HwButton variant="dark" size={22} sub="MEMORY" midiId={id('call-r')} onDown={() => engine.loopCall(i, 1, shift)} title="Pętla ×2 / następny cue (SHIFT: zapisz do hot cue)">
              <span className="text-[8px] text-zinc-300">▶</span>
            </HwButton>
          </div>
        </div>
        <HwButton
          variant="ringOrange"
          size={34}
          top={<span className={engine.getMasterIndex() === i && loaded ? 'text-[#ffb46a]' : ''}>— MASTER</span>}
          sub="TEMPO RANGE"
          lit={d.sync}
          midiId={id('sync')}
          onDown={() => {
            syncLong.current = false;
            syncTimer.current = window.setTimeout(() => {
              syncLong.current = true;
              engine.setMaster(i);
            }, 600);
          }}
          onUp={() => {
            window.clearTimeout(syncTimer.current);
            if (syncLong.current) return;
            if (shift) engine.cycleTempoRange(i);
            else engine.toggleSync(i);
          }}
          title="BEAT SYNC (przytrzymaj: MASTER, SHIFT: zakres tempa)"
        >
          <span className="text-[7px] leading-[1.05] text-[#ffb46a]">BEAT<br />SYNC</span>
        </HwButton>
      </div>

      {/* jog */}
      <div className="flex justify-center">
        <JogWheel engine={engine} deck={i} shift={shift} size={236} />
      </div>

      {/* bottom section */}
      <div className="flex items-end gap-3">
        <div className="flex flex-col gap-2 flex-1">
          <div className="flex items-end justify-between">
            <HwButton variant="rect" size={26} width={30} top="SHIFT" lit={shift} midiId={id('shift')} onDown={() => setShift(true)} onUp={() => setShift(false)} title="SHIFT (lub klawisz Shift na klawiaturze)" />
            <div className="flex gap-1.5">
              {modeBtn('hotcue', 'keyboard', 'HOT CUE', 'KEYBOARD')}
              {modeBtn('padfx1', 'padfx2', 'PAD FX1', 'PAD FX2')}
              {modeBtn('beatjump', 'beatloop', 'BEAT JUMP', 'BEAT LOOP')}
              {modeBtn('sampler', 'keyshift', 'SAMPLER', 'KEY SHIFT')}
            </div>
          </div>
          <div className="flex gap-3 items-center">
            <div className="flex flex-col gap-2 items-center">
              <HwButton variant="ringOrange" size={48} lit={atCue || d.cueHeld} blink={loaded && d.playing} midiId={id('cue')} onDown={() => engine.cueDown(i, shift)} onUp={() => engine.cueUp(i)} title="CUE (SHIFT: powrót na początek)">
                <span className="text-[11px] text-zinc-200">CUE</span>
              </HwButton>
              <HwButton variant="ringGreen" size={48} lit={d.playing} blink={loaded && !d.playing} midiId={id('play')} onDown={() => engine.playPause(i, shift)} title="PLAY/PAUSE (SHIFT: stutter od cue)">
                <span className="text-[13px] text-zinc-200">▶‖</span>
              </HwButton>
              <span className="text-[8px] font-semibold text-zinc-400 tracking-wider">PLAY/PAUSE</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {Array.from({ length: 8 }).map((_, n) => {
                const p = padInfo(n);
                return <PerfPad key={n} color={p.color} label={p.label} active={p.active} dim={p.dim && !p.active} midiId={id(`pad${n}`)} onDown={() => padDown(n)} onUp={() => padUp(n)} />;
              })}
            </div>
          </div>
        </div>
        <div className="flex flex-col items-center">
          <span className="text-[10px] text-zinc-400 font-bold">−</span>
          <Fader value={d.tempoPct} min={-d.tempoRange} max={d.tempoRange} def={0} invert length={200} midiId={id('tempo')} onChange={(v) => engine.setTempo(i, Math.abs(v) < d.tempoRange * 0.012 ? 0 : v)} ticks={11} />
          <span className="text-[10px] text-zinc-400 font-bold">+</span>
          <span className="text-[8px] font-semibold text-zinc-400 tracking-wider">TEMPO</span>
          <span className="text-[8px] font-mono text-zinc-500">{rangeLabel}</span>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Mixer
function MixerPanel({ engine, shift, onToast, onViewToggle }: { engine: DjEngine; shift: boolean; onToast: (m: string) => void; onViewToggle: () => void }) {
  const m = engine.mixer;
  const bf = m.beatFx;
  const ch = engine.channels;
  const browse = useRef<{ y: number; acc: number } | null>(null);

  const instantDouble = (i: 0 | 1) => {
    const o = engine.decks[1 - i];
    if (!o.track) return;
    const pos = engine.getPosition((1 - i) as 0 | 1);
    engine.loadTrack(i, o.track);
    engine.decks[i].tempoPct = o.tempoPct;
    engine.applyRate(i);
    engine.seek(i, pos);
    if (o.playing) engine.play(i);
  };

  const strip = (i: 0 | 1) => (
    <div className="flex flex-col items-center gap-0.5">
      <Knob label="TRIM" value={ch[i].trim} min={-1} max={1} def={0} bipolar size={26} minLabel="−∞" maxLabel="+9" midiId={`m-trim${i}`} onChange={(v) => engine.setChannel(i, { trim: v })} />
      <Knob label="HI" value={ch[i].hi} min={-1} max={1} def={0} bipolar size={34} big minLabel="−26" maxLabel="+6" midiId={`m-hi${i}`} onChange={(v) => engine.setChannel(i, { hi: v })} />
      <Knob label="MID" value={ch[i].mid} min={-1} max={1} def={0} bipolar size={34} big minLabel="−26" maxLabel="+6" midiId={`m-mid${i}`} onChange={(v) => engine.setChannel(i, { mid: v })} />
      <Knob label="LOW" value={ch[i].low} min={-1} max={1} def={0} bipolar size={34} big minLabel="−26" maxLabel="+6" midiId={`m-low${i}`} onChange={(v) => engine.setChannel(i, { low: v })} />
      <Knob label="CFX" value={ch[i].cfx} min={-1} max={1} def={0} bipolar size={34} big minLabel="LOW" maxLabel="HI" midiId={`m-cfx${i}`} onChange={(v) => engine.setChannel(i, { cfx: Math.abs(v) < 0.04 ? 0 : v })} />
      <div className="mt-2">
        <HwButton variant="rectOrange" size={30} width={40} lit={ch[i].cue} midiId={`m-cue${i}`} onDown={() => engine.setChannel(i, { cue: !ch[i].cue })} title="Odsłuch kanału w słuchawkach">
          <span className="text-[9px]">CUE</span>
        </HwButton>
      </div>
      <span className="text-sm font-bold text-zinc-200 font-mono">{i + 1}</span>
      <Fader value={ch[i].fader} min={0} max={1} def={0.8} length={128} midiId={`m-fader${i}`} onChange={(v) => engine.setChannel(i, { fader: v })} />
    </div>
  );

  return (
    <div className="relative flex flex-col px-3 pt-3 pb-3 border-x border-black/70 bg-[#1b1c1f]">
      {/* LOAD / BACK / LOAD */}
      <div className="flex items-start justify-center gap-6">
        <HwButton variant="rect" size={28} width={44} top="LOAD" sub="◢ DOUBLE" midiId="m-load0" onDown={() => (shift ? instantDouble(0) : engine.loadSelected(0))} title="Załaduj zaznaczony utwór na DECK 1 (SHIFT: instant double)" />
        <div className="flex flex-col items-center">
          <div
            className="w-9 h-9 rounded-full border-2 border-black bg-gradient-to-b from-[#3a3c42] to-[#111214] cursor-ns-resize touch-none flex items-center justify-center"
            onPointerDown={(e) => {
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              browse.current = { y: e.clientY, acc: 0 };
            }}
            onPointerMove={(e) => {
              const b = browse.current;
              if (!b) return;
              const dy = e.clientY - b.y;
              b.y = e.clientY;
              b.acc += dy;
              while (Math.abs(b.acc) > 14) {
                engine.browse(b.acc > 0 ? 1 : -1);
                b.acc -= Math.sign(b.acc) * 14;
              }
            }}
            onPointerUp={() => (browse.current = null)}
            onWheel={(e) => engine.browse(e.deltaY > 0 ? 1 : -1)}
            onDoubleClick={onViewToggle}
            role="slider"
            aria-label="Pokrętło przeglądania biblioteki (BACK)"
            aria-valuenow={engine.browseIndex}
          >
            <div className="w-0.5 h-3 bg-zinc-200 -translate-y-1.5 rounded" />
          </div>
          <span className="text-[8px] text-zinc-500 border border-zinc-700 px-1 rounded-[2px] mt-0.5">BACK</span>
        </div>
        <HwButton variant="rect" size={28} width={44} top="LOAD" sub="VIEW" midiId="m-load1" onDown={() => (shift ? onViewToggle() : engine.loadSelected(1))} title="Załaduj zaznaczony utwór na DECK 2 (SHIFT: VIEW)" />
      </div>

      <div className="flex gap-2 mt-2">
        {/* left column */}
        <div className="flex flex-col items-center gap-2 w-[86px]">
          <div className="text-center leading-tight mt-1">
            <div className="text-[7px] text-zinc-500 tracking-widest">PERFORMANCE</div>
            <div className="text-[7px] text-zinc-500 tracking-widest">DJ CONTROLLER</div>
            <div className="text-[13px] font-bold text-zinc-200 font-[var(--font-display)]">RZ-FLX</div>
            <div className="text-[8px] text-[#ffb46a] tracking-wider">rezonans · AI</div>
          </div>
          <div className="relative">
            <Knob
              label="MIC LEVEL"
              value={m.micLevel}
              min={0}
              max={1}
              def={0}
              size={28}
              minLabel="−∞"
              maxLabel="0"
              midiId="m-mic"
              onChange={(v) => {
                engine.setMixer({ micLevel: v });
                if (v > 0.03 && !m.micOn) void engine.toggleMic().then((err) => err && onToast(`Mikrofon: ${err}`));
              }}
            />
            <button type="button" onClick={() => void engine.toggleMic().then((err) => err && onToast(`Mikrofon: ${err}`))} className={`absolute -right-2 top-4 ${m.micOn ? 'text-rose-400' : 'text-zinc-600'}`} title="Mikrofon ON/OFF" aria-label="Mikrofon włącz/wyłącz">
              <Mic className="w-3 h-3" />
            </button>
          </div>
          <HwButton
            variant="orange"
            size={26}
            lit={m.smartCfx}
            sub="FX SELECT"
            midiId="m-smartcfx"
            onDown={() => {
              if (shift) {
                const idx = CFX_MODES.findIndex((c) => c.id === m.cfxMode);
                engine.setMixer({ cfxMode: CFX_MODES[(idx + 1) % CFX_MODES.length].id });
              } else engine.setMixer({ smartCfx: !m.smartCfx });
            }}
            title="SMART CFX (SHIFT: wybór efektu CFX)"
          >
            <span className="text-[6.5px] leading-[1.05] text-black">SMART<br />CFX</span>
          </HwButton>
          <span className="text-[8px] font-mono text-[#ffb46a] -mt-1">{CFX_MODES.find((c) => c.id === m.cfxMode)?.label}</span>
          <Knob label="🎧 MIX" value={m.hpMix} min={-1} max={1} def={0} bipolar size={28} minLabel="CUE" maxLabel="MST" midiId="m-hpmix" onChange={(v) => engine.setMixer({ hpMix: v })} />
          <Knob label="🎧 LEVEL" value={m.hpLevel} min={0} max={1} def={0.6} size={28} minLabel="−∞" maxLabel="0" midiId="m-hplevel" onChange={(v) => engine.setMixer({ hpLevel: v })} />
          <HwButton variant="orange" size={26} lit={m.smartFader} midiId="m-smartfader" onDown={() => engine.setMixer({ smartFader: !m.smartFader })} title="SMART FADER: auto-sync BPM + bass swap na crossfaderze">
            <span className="text-[6.5px] leading-[1.05] text-black">SMART<br />FADER</span>
          </HwButton>
        </div>

        {/* channel strips + meters */}
        <div className="flex gap-1.5 items-start">
          {strip(0)}
          <div className="flex flex-col items-center pt-[86px]">
            <span className="text-[7px] text-zinc-500 mb-1">MIDI</span>
            <div className="flex gap-1">
              <LevelMeter engine={engine} source="ch0" />
              <LevelMeter engine={engine} source="ch1" />
            </div>
          </div>
          {strip(1)}
        </div>

        {/* right column */}
        <div className="flex flex-col items-center gap-2 w-[96px]">
          <Knob label="MASTER LEVEL" value={m.masterLevel} min={0} max={1} def={0.75} size={34} minLabel="−∞" maxLabel="0" midiId="m-master" onChange={(v) => engine.setMixer({ masterLevel: v })} />
          <div className="flex gap-1 items-center">
            <LevelMeter engine={engine} source="mL" segments={7} />
            <HwButton variant="rectOrange" size={28} width={36} lit={m.masterCue} midiId="m-mastercue" onDown={() => engine.setMixer({ masterCue: !m.masterCue })} title="Odsłuch MASTER w słuchawkach">
              <span className="text-[9px]">CUE</span>
            </HwButton>
            <LevelMeter engine={engine} source="mR" segments={7} />
          </div>
          <div className="text-[10px] font-bold text-zinc-200 tracking-wider mt-1">BEAT FX</div>
          <div className="w-full bg-black border border-zinc-700 rounded-sm px-1 py-0.5 text-center font-mono">
            <div className={`text-[10px] font-bold ${bf.on ? 'text-[#ffb46a]' : 'text-zinc-300'}`}>{BEAT_FX_LIST.find((f) => f.id === bf.type)?.label}</div>
            <div className="text-[9px] text-zinc-400">
              {fracLabel(BEAT_FRACTIONS[bf.fracIdx])} · {engine.masterBpm().toFixed(1)}
              {bf.tapBpm ? ' TAP' : ''}
            </div>
          </div>
          <Switch3
            value={bf.channel}
            options={[
              { id: '1', label: '1' },
              { id: '2', label: '2' },
              { id: 'both', label: '1&2' },
            ]}
            midiId="m-fxch"
            onChange={(v) => engine.setBeatFx({ channel: v })}
          />
          <HwButton variant="rect" size={26} width={34} top="FX SELECT" midiId="m-fxsel" onDown={() => engine.nextBeatFx(shift ? -1 : 1)} title="Wybór efektu BEAT FX (SHIFT: wstecz)">
            <span className="text-[9px]">▼</span>
          </HwButton>
          <div className="flex flex-col items-center">
            <span className="text-[9px] font-semibold text-zinc-300">BEAT</span>
            <div className="flex gap-1">
              <HwButton variant="rect" size={22} width={26} sub="AUTO" midiId="m-beatl" onDown={() => (shift ? engine.setBeatFx({ tapBpm: null }) : engine.beatFxStep(-1))} title="Krótszy podział (SHIFT: AUTO BPM)">
                <span className="text-[8px]">◀</span>
              </HwButton>
              <HwButton variant="rect" size={22} width={26} sub="TAP" midiId="m-beatr" onDown={() => (shift ? engine.tap() : engine.beatFxStep(1))} title="Dłuższy podział (SHIFT: TAP tempo)">
                <span className="text-[8px]">▶</span>
              </HwButton>
            </div>
          </div>
          <Knob label="LEVEL/DEPTH" value={bf.depth} min={0} max={1} def={0.5} size={32} minLabel="MIN" maxLabel="MAX" midiId="m-fxdepth" onChange={(v) => engine.setBeatFx({ depth: v })} />
          <HwButton variant="orange" size={34} top="ON/OFF" sub="RELEASE FX" lit={bf.on} blink={bf.on} midiId="m-fxon" onDown={() => (shift ? engine.releaseFx() : engine.setBeatFx({ on: !bf.on }))} title="BEAT FX ON/OFF (SHIFT: RELEASE FX)" />
        </div>
      </div>

      {/* crossfader */}
      <div className="flex flex-col items-center mt-2">
        <div className="text-[13px] italic font-bold text-zinc-300 tracking-wide font-[var(--font-display)] mb-1">Rezonans DJ</div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => engine.setMixer({ xfCurve: m.xfCurve === 'smooth' ? 'sharp' : 'smooth' })}
            className={`text-[8px] font-mono px-1 rounded-sm border ${m.xfCurve === 'sharp' ? 'border-[#ff9a3c] text-[#ffb46a]' : 'border-zinc-700 text-zinc-500'}`}
            title="Krzywa crossfadera: SMOOTH (miksowanie) / SHARP (skrecz — szybkie cięcie)"
          >
            {m.xfCurve === 'sharp' ? 'SCRATCH' : 'SMOOTH'}
          </button>
          <Fader value={m.crossfader} min={-1} max={1} def={0} orientation="h" length={130} midiId="m-xfader" ticks={7} onChange={(v) => engine.setMixer({ crossfader: Math.abs(v) < 0.03 ? 0 : v })} />
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Library browser
function Browser({ engine, onFiles }: { engine: DjEngine; onFiles: (f: FileList) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current?.querySelector('[data-sel="1"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [engine.browseIndex]);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <div className="bg-[#0b0c0f] border border-[#22252c] rounded-md flex flex-col min-h-0">
      <div className="flex items-center justify-between px-2 py-1 border-b border-[#1a1d23]">
        <span className="text-[10px] font-bold text-zinc-300 tracking-wider">BIBLIOTEKA ({engine.library.length})</span>
        <label className="hw-btn inline-flex items-center gap-1 text-[10px] text-zinc-300 border border-zinc-700 rounded px-1.5 py-0.5 cursor-pointer hover:border-zinc-500">
          <Upload className="w-3 h-3" /> Wczytaj audio
          <input type="file" accept="audio/*" multiple className="hidden" onChange={(e) => e.target.files && onFiles(e.target.files)} />
        </label>
      </div>
      <div ref={listRef} className="overflow-y-auto max-h-[176px] text-[11px]">
        {engine.library.length === 0 && <div className="p-3 text-zinc-500 text-center">Ładowanie utworów demo…</div>}
        {engine.library.map((t, k) => {
          const sel = k === engine.browseIndex;
          const onDeck = engine.decks.map((d) => d.track?.id === t.id);
          return (
            <div
              key={t.id}
              data-sel={sel ? '1' : '0'}
              onClick={() => {
                engine.browseIndex = k;
                engine.bump();
              }}
              className={`flex items-center gap-2 px-2 py-1 cursor-pointer border-b border-[#14161a] ${sel ? 'bg-[#ff9a3c]/15 text-zinc-100' : 'text-zinc-400 hover:bg-white/5'}`}
            >
              <span className="w-4 text-[9px] font-mono text-zinc-600">{k + 1}</span>
              <span className={`text-[8px] font-bold px-1 rounded-sm ${t.source === 'ai' ? 'bg-fuchsia-500/25 text-fuchsia-300' : t.source === 'file' ? 'bg-sky-500/20 text-sky-300' : 'bg-zinc-700 text-zinc-300'}`}>
                {t.source === 'ai' ? 'AI' : t.source === 'file' ? 'PLIK' : 'DEMO'}
              </span>
              <span className="flex-1 truncate">{t.title}</span>
              <span className="font-mono text-[10px] w-12 text-right">{t.bpm.toFixed(1)}</span>
              <span className="font-mono text-[10px] w-14 truncate">{t.key || '—'}</span>
              <span className="font-mono text-[10px] w-9 text-right">{fmt(t.duration)}</span>
              {onDeck[0] && <span className="text-[8px] font-bold text-[#7cc0ff]">D1</span>}
              {onDeck[1] && <span className="text-[8px] font-bold text-[#ffb46a]">D2</span>}
              <button type="button" onClick={(e) => { e.stopPropagation(); engine.loadTrack(0, t); }} className="text-[9px] border border-[#3aa0ff]/60 text-[#7cc0ff] rounded px-1">1</button>
              <button type="button" onClick={(e) => { e.stopPropagation(); engine.loadTrack(1, t); }} className="text-[9px] border border-[#ff9a3c]/60 text-[#ffb46a] rounded px-1">2</button>
              {t.source !== 'demo' && (
                <button type="button" onClick={(e) => { e.stopPropagation(); engine.removeTrack(t.id); }} className="text-[10px] text-zinc-600 hover:text-rose-400" aria-label="Usuń z biblioteki">×</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Sampler bank
function SamplerBank({ engine, onToast }: { engine: DjEngine; onToast: (m: string) => void }) {
  return (
    <section className="bg-[#111317] border border-[#23262d] rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 font-[var(--font-display)]">Sampler — 16 slotów</h2>
          <p className="text-[11px] text-zinc-500">Sloty 1–8 = pady DECK 1, 9–16 = pady DECK 2 (tryb SAMPLER). Pętle startują na najbliższy beat MASTER.</p>
        </div>
        <Knob label="VOL" value={engine.mixer.samplerVolume} min={0} max={1} def={0.8} size={28} midiId="m-samplervol" onChange={(v) => engine.setMixer({ samplerVolume: v })} />
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {engine.sampler.map((s, k) => {
          const playing = engine.samplerPlaying.has(k);
          return (
            <div key={k} className={`rounded border p-1.5 flex flex-col gap-1 ${playing ? 'border-fuchsia-400 bg-fuchsia-500/10' : 'border-[#2a2e36] bg-[#0a0b0d]'}`}>
              <div className="flex items-center justify-between">
                <span className="text-[9px] font-mono text-zinc-500">{k + 1}</span>
                {s && <span className={`text-[8px] font-bold ${s.kind === 'loop' ? 'text-[#ffb46a]' : 'text-fuchsia-300'}`}>{s.kind === 'loop' ? 'LOOP' : 'SHOT'}</span>}
              </div>
              <button
                type="button"
                onPointerDown={() => void engine.init().then(() => engine.triggerSampler(k))}
                className="hw-btn text-[10px] text-left truncate text-zinc-200 min-h-[16px]"
                disabled={!s}
              >
                {s ? s.name : <span className="text-zinc-600">pusty</span>}
              </button>
              <div className="flex items-center gap-1">
                <select
                  value=""
                  onChange={async (e) => {
                    const v = e.target.value;
                    if (!v) return;
                    const def = ONE_SHOT_DEFS.find((o) => o.id === v)!;
                    engine.setSamplerSlot(k, { name: def.name, buffer: await renderOneShot(v), kind: 'oneshot', gain: 0.9 });
                  }}
                  className="flex-1 min-w-0 bg-transparent text-[9px] text-zinc-500 border border-[#22252c] rounded"
                  aria-label={`Przypisz one-shot do slotu ${k + 1}`}
                >
                  <option value="">one-shot…</option>
                  {ONE_SHOT_DEFS.map((o) => (
                    <option key={o.id} value={o.id} className="bg-[#111317]">
                      {o.name}
                    </option>
                  ))}
                </select>
                <label className="text-[9px] text-zinc-500 cursor-pointer hover:text-zinc-200" title="Wczytaj plik audio do slotu">
                  <Upload className="w-3 h-3" />
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      await engine.init();
                      try {
                        const buf = await engine.ctx!.decodeAudioData(await f.arrayBuffer());
                        engine.setSamplerSlot(k, { name: f.name.replace(/\.[^.]+$/, ''), buffer: buf, kind: buf.duration > 2.5 ? 'loop' : 'oneshot', gain: 0.9 });
                      } catch {
                        onToast('Nie udało się zdekodować pliku audio.');
                      }
                    }}
                  />
                </label>
                {s && (
                  <button type="button" onClick={() => engine.setSamplerSlot(k, s.kind === 'loop' ? { ...s, kind: 'oneshot' } : { ...s, kind: 'loop' })} className="text-[9px] text-zinc-500 hover:text-zinc-200" title="Przełącz LOOP / ONE-SHOT">
                    ⟲
                  </button>
                )}
                {s && (
                  <button type="button" onClick={() => engine.setSamplerSlot(k, null)} className="text-[10px] text-zinc-600 hover:text-rose-400" aria-label="Wyczyść slot">
                    ×
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ Classic loop library
const CLASSICS = buildClassicLibrary();
const classicCache = new Map<string, AudioBuffer>();
async function classicBuffer(l: ClassicLoop) {
  let b = classicCache.get(l.id);
  if (!b) {
    b = await renderLoop(l);
    classicCache.set(l.id, b);
  }
  return b;
}

function ClassicLibrary({ engine, onToast, onEdit }: { engine: DjEngine; onToast: (m: string) => void; onEdit: (l: AiLoop) => void }) {
  const [playing, setPlaying] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('Wszystkie');
  const [slot, setSlot] = useState(8);
  const genres = ['Wszystkie', 'Ciężkie / 808', ...Array.from(new Set(CLASSICS.map((c) => c.genre)))];
  const list = CLASSICS.filter((c) => filter === 'Wszystkie' || (filter === 'Ciężkie / 808' ? c.heavy : c.genre === filter));
  useEffect(() => () => engine.preview(null), [engine]);

  const run = async (l: ClassicLoop, fn: (b: AudioBuffer) => Promise<void> | void) => {
    setBusy(l.id);
    try {
      await engine.init();
      await fn(await classicBuffer(l));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="bg-[#111317] border border-[#23262d] rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 font-[var(--font-display)]">Klasyczna biblioteka pętli ({CLASSICS.length})</h2>
          <p className="text-[11px] text-zinc-500">Wbudowane, syntezowane klasyki gatunków: boom bap, ciężkie 808, trap, G-funk, electro, house, techno, jungle, dub.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {genres.map((g) => (
            <button key={g} type="button" onClick={() => setFilter(g)} className={`hw-btn text-[10px] px-2 py-0.5 rounded-full border ${filter === g ? 'border-[#ff9a3c] text-[#ffb46a]' : 'border-[#2a2e36] text-zinc-400'}`}>
              {g}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
        {list.map((l) => (
          <div key={l.id} className={`rounded-md border p-2.5 flex flex-col gap-1.5 ${playing === l.id ? 'border-[#39e36b] bg-[#39e36b]/5' : 'border-[#2a2e36] bg-[#0a0b0d]'}`}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-100 truncate">{l.title}</span>
              <span className="text-[10px] font-mono text-zinc-500 shrink-0">{l.bpm} BPM · {l.key}</span>
            </div>
            <div className="flex gap-1 items-center">
              <span className="text-[9px] px-1.5 rounded-sm bg-zinc-800 text-zinc-300">{l.genre}</span>
              {l.heavy && <span className="text-[9px] px-1.5 rounded-sm bg-rose-500/20 text-rose-300 font-bold">HEAVY 808</span>}
              {l.crackle && <span className="text-[9px] px-1.5 rounded-sm bg-amber-500/15 text-amber-300">winyl</span>}
            </div>
            <p className="text-[10px] text-zinc-500 leading-snug">{l.description}</p>
            <div className="flex flex-wrap gap-1 pt-0.5 text-[10px]">
              <button
                type="button"
                disabled={busy === l.id}
                onClick={() =>
                  playing === l.id
                    ? (engine.preview(null), setPlaying(null))
                    : run(l, (b) => {
                        engine.preview(b, true);
                        setPlaying(l.id);
                      })
                }
                className={`hw-btn px-2 py-0.5 rounded border ${playing === l.id ? 'bg-[#39e36b] text-black border-[#39e36b]' : 'border-[#2a2e36] text-zinc-200'}`}
              >
                {busy === l.id ? '…' : playing === l.id ? '■ Stop' : '▶ Odsłuch'}
              </button>
              {([0, 1] as const).map((i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() =>
                    run(l, async (b) => {
                      const t = await trackFromLoop(l, b, 16);
                      engine.addTrack(t);
                      engine.loadTrack(i, t);
                      onToast(`„${l.title}” na DECK ${i + 1} (32 takty).`);
                    })
                  }
                  className={`hw-btn px-2 py-0.5 rounded border ${i === 0 ? 'border-[#3aa0ff]/70 text-[#7cc0ff]' : 'border-[#ff9a3c]/70 text-[#ffb46a]'}`}
                >
                  → D{i + 1}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  run(l, (b) => {
                    engine.setSamplerSlot(slot, { name: l.title, buffer: b, kind: 'loop', bpm: l.bpm, gain: 0.9 });
                    onToast(`„${l.title}” w slocie samplera ${slot + 1}.`);
                    setSlot((s) => (s + 1) % 16);
                  })
                }
                className="hw-btn px-2 py-0.5 rounded border border-fuchsia-500/70 text-fuchsia-300"
                title={`Przypisz do slotu samplera ${slot + 1}`}
              >
                → Sampler {slot + 1}
              </button>
              <button type="button" onClick={() => onEdit(l)} className="hw-btn px-2 py-0.5 rounded border border-[#2a2e36] text-zinc-300">
                Edytuj w Loop Lab
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ Scale-to-fit wrapper (tablets)
function ScaleToFit({ baseWidth, children }: { baseWidth: number; children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [h, setH] = useState<number | undefined>(undefined);
  useEffect(() => {
    const update = () => {
      const w = outer.current?.clientWidth ?? baseWidth;
      const s = Math.min(1, w / baseWidth);
      setScale(s);
      setH((inner.current?.offsetHeight ?? 0) * s);
    };
    update();
    const ro = new ResizeObserver(update);
    if (outer.current) ro.observe(outer.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, [baseWidth]);
  return (
    <div ref={outer} className="w-full" style={{ height: h }}>
      <div ref={inner} style={{ width: baseWidth, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Main tab
interface Props {
  studioSteps: SequencerStep[];
  studioBpm: number;
  onToast: (m: string) => void;
}

const MIDI_KEY = 'rezonans-dj-midi-map-v1';

export function DjControllerTab({ studioSteps, studioBpm, onToast }: Props) {
  const engine = useMemo(getEngine, []);
  useEngineVersion(engine);
  const [deckShift, setDeckShift] = useState<[boolean, boolean]>([false, false]);
  const [kbShift, setKbShift] = useState(false);
  const [view, setView] = useState<'normal' | 'big'>('normal');
  const [starting, setStarting] = useState(false);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [externalLoop, setExternalLoop] = useState<{ loop: AiLoop; nonce: number } | null>(null);

  // ---------------- MIDI learn registry
  const handlers = useRef(new Map<string, MidiHandlers>());
  const [learning, setLearning] = useState(false);
  const [learnTarget, setLearnTarget] = useState<string | null>(null);
  const [midiMap, setMidiMap] = useState<Record<string, { id: string; kind: 'button' | 'value' | 'rel' }>>(() => {
    try {
      return JSON.parse(localStorage.getItem(MIDI_KEY) || '{}');
    } catch {
      return {};
    }
  });
  const [midiInputs, setMidiInputs] = useState<string[]>([]);
  const midiMapRef = useRef(midiMap);
  midiMapRef.current = midiMap;
  const learnRef = useRef<{ learning: boolean; target: string | null }>({ learning: false, target: null });
  learnRef.current = { learning, target: learnTarget };

  const registry: MidiRegistry = useMemo(
    () => ({
      handlers: handlers.current,
      learning,
      learnTarget,
      setLearnTarget: (id: string) => setLearnTarget(id),
      mapped: new Set(Object.values(midiMap).map((v) => v.id)),
    }),
    [learning, learnTarget, midiMap]
  );

  const connectMidi = useCallback(async () => {
    const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccess> };
    if (!nav.requestMIDIAccess) {
      onToast('Web MIDI nie jest dostępne w tej przeglądarce (użyj Chrome / Edge).');
      return;
    }
    try {
      const access = await nav.requestMIDIAccess();
      const bind = () => {
        const names: string[] = [];
        access.inputs.forEach((inp) => {
          names.push(inp.name || 'MIDI');
          inp.onmidimessage = (ev: MIDIMessageEvent) => {
            const data = ev.data;
            if (!data || data.length < 2) return;
            const [st, d1, d2 = 0] = Array.from(data);
            const type = st & 0xf0;
            const chn = st & 0x0f;
            if (type === 0xf0) return;
            const isNote = type === 0x90 || type === 0x80;
            const key = type === 0xe0 ? `e0-${chn}` : `${isNote ? 0x90 : type}-${chn}-${d1}`;
            const lr = learnRef.current;
            if (lr.learning && lr.target) {
              if (isNote && type === 0x80) return;
              const kind: 'button' | 'value' | 'rel' = lr.target.startsWith('jog-') ? 'rel' : isNote ? 'button' : handlers.current.get(lr.target)?.value && !lr.target.includes('-mode-') ? 'value' : 'button';
              const next = { ...midiMapRef.current };
              Object.keys(next).forEach((k) => next[k].id === lr.target && delete next[k]);
              next[key] = { id: lr.target, kind };
              setMidiMap(next);
              localStorage.setItem(MIDI_KEY, JSON.stringify(next));
              setLearnTarget(null);
              return;
            }
            const map = midiMapRef.current[key];
            if (!map) return;
            const h = handlers.current.get(map.id);
            if (!h) return;
            const val = type === 0xe0 ? ((d2 << 7) | d1) / 16383 : d2 / 127;
            if (map.kind === 'button') h.button?.(isNote ? type === 0x90 && d2 > 0 : d2 > 63);
            else if (map.kind === 'value') h.value?.(val);
            else h.rel?.(d2 < 32 ? d2 : d2 > 96 ? d2 - 128 : d2 - 64);
          };
        });
        setMidiInputs(names);
      };
      bind();
      access.onstatechange = bind;
      onToast(access.inputs.size ? 'Połączono z kontrolerem MIDI. Włącz MIDI LEARN, kliknij element i porusz fizycznym przyciskiem / gałką.' : 'Brak podłączonych urządzeń MIDI.');
    } catch (e) {
      onToast(`MIDI: ${e instanceof Error ? e.message : 'brak zgody'}`);
    }
  }, [onToast]);

  // ---------------- keyboard shift + shortcuts
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setKbShift(true);
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.repeat) return;
      if (e.code === 'KeyZ') engine.playPause(0);
      if (e.code === 'KeyM') engine.playPause(1);
      if (e.code === 'KeyA') engine.cueDown(0, e.shiftKey);
      if (e.code === 'KeyK') engine.cueDown(1, e.shiftKey);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setKbShift(false);
      if (e.code === 'KeyA') engine.cueUp(0);
      if (e.code === 'KeyK') engine.cueUp(1);
    };
    const blur = () => setKbShift(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [engine]);

  // ---------------- engine start + demo content
  const start = async () => {
    setStarting(true);
    try {
      await engine.init();
      if (!DEMOS_LOADED) {
        DEMOS_LOADED = true;
        const [demos, shots] = await Promise.all([
          buildDemoTracks(),
          Promise.all(['kick', 'snare', 'clap', 'hat', 'horn', 'siren', 'scratch', 'impact', 'laser', 'rewind', 'crash', 'chord'].map(async (id) => ({ id, buf: await renderOneShot(id) }))),
        ]);
        demos.forEach((t) => engine.addTrack(t));
        engine.loadTrack(0, demos[0]);
        engine.loadTrack(1, demos[1]);
        engine.browseIndex = 0;
        shots.forEach((s, k) => engine.setSamplerSlot(k, { name: ONE_SHOT_DEFS.find((o) => o.id === s.id)!.name, buffer: s.buf, kind: 'oneshot', gain: 0.9 }));
        onToast('Kontroler gotowy — dwa utwory demo załadowane na decki, sampler wypełniony one-shotami.');
      }
      setOutputs(await engine.listOutputDevices());
    } catch (e) {
      onToast(`Nie udało się uruchomić silnika audio: ${e instanceof Error ? e.message : e}`);
    } finally {
      setStarting(false);
    }
  };

  const onFiles = async (files: FileList) => {
    await engine.init();
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('audio/') && !/\.(mp3|wav|ogg|flac|m4a|aac|webm)$/i.test(f.name)) continue;
      try {
        const t = await trackFromFile(f, engine.ctx!);
        engine.addTrack(t);
        onToast(`Dodano „${t.title}” — wykryte tempo ${t.bpm.toFixed(1)} BPM.`);
      } catch {
        onToast(`Nie udało się zdekodować pliku ${f.name}.`);
      }
    }
  };

  const toggleRec = async () => {
    if (engine.mixer.recording) {
      const blob = await engine.stopRecording();
      if (blob) {
        const ext = blob.type.includes('mp4') ? 'm4a' : 'webm';
        triggerBlobDownload(blob, `rezonans-dj-mix-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`);
        onToast('Nagrywanie miksu zakończone — plik pobrany.');
      }
    } else {
      const err = engine.startRecording();
      onToast(err ? `Nagrywanie: ${err}` : 'Nagrywanie miksu MASTER rozpoczęte.');
    }
  };

  const shiftFor = (i: 0 | 1) => deckShift[i] || kbShift;
  const anyShift = deckShift[0] || deckShift[1] || kbShift;
  const m = engine.mixer;

  return (
    <MidiCtx.Provider value={registry}>
      <KnobDefs />
      <div
        className="space-y-4 relative"
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length) void onFiles(e.dataTransfer.files);
        }}
      >
        {dragOver && (
          <div className="absolute inset-0 z-40 border-2 border-dashed border-[#ff9a3c] rounded-lg bg-black/60 flex items-center justify-center text-[#ffb46a] text-sm font-semibold pointer-events-none">
            Upuść pliki audio, aby dodać je do biblioteki
          </div>
        )}

        {/* toolbar */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <button type="button" onClick={start} disabled={starting} className={`hw-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold border ${engine.ready ? 'border-[#39e36b]/60 text-[#39e36b]' : 'bg-[#ff9a3c] text-black border-[#ff9a3c]'}`}>
            <Power className="w-3.5 h-3.5" />
            {engine.ready ? 'Silnik aktywny' : starting ? 'Uruchamianie…' : 'Włącz kontroler'}
          </button>
          <button type="button" onClick={() => engine.setMixer({ quantize: !m.quantize })} className={`hw-btn px-2 py-1.5 rounded-md border font-mono font-bold ${m.quantize ? 'border-[#ff9a3c] text-[#ffb46a]' : 'border-zinc-700 text-zinc-500'}`} title="QUANTIZE: pętle, hot cue i beat jump przyciągane do siatki beatów">
            Q
          </button>
          <button type="button" onClick={() => { engine.vinylBrakeOnStop = !engine.vinylBrakeOnStop; engine.bump(); }} className={`hw-btn px-2 py-1.5 rounded-md border ${engine.vinylBrakeOnStop ? 'border-[#ff9a3c] text-[#ffb46a]' : 'border-zinc-700 text-zinc-500'}`} title="Hamowanie winyla przy PAUSE">
            Vinyl brake
          </button>
          <button type="button" onClick={toggleRec} disabled={!engine.ready} className={`hw-btn inline-flex items-center gap-1 px-2 py-1.5 rounded-md border disabled:opacity-40 ${m.recording ? 'bg-rose-500/25 border-rose-500 text-rose-300 animate-pulse' : 'border-zinc-700 text-zinc-300'}`}>
            <CircleDot className="w-3.5 h-3.5" /> {m.recording ? 'Stop REC' : 'REC miks'}
          </button>
          <label className="inline-flex items-center gap-1 text-zinc-400" title="Osobne wyjście audio dla słuchawek (CUE). Wymaga drugiej karty / interfejsu.">
            <Headphones className="w-3.5 h-3.5" />
            <select
              value={m.hpDeviceId ?? ''}
              onFocus={async () => engine.ready && setOutputs(await engine.listOutputDevices())}
              onChange={async (e) => {
                const err = await engine.setHeadphoneDevice(e.target.value || null);
                if (err) onToast(`Słuchawki: ${err}`);
              }}
              className="bg-[#0a0b0d] border border-zinc-700 rounded px-1 py-1 text-zinc-200 max-w-[180px]"
              disabled={!engine.ready}
            >
              <option value="">Słuchawki: wył.</option>
              {outputs.map((o) => (
                <option key={o.deviceId} value={o.deviceId}>
                  {o.label || `Wyjście ${o.deviceId.slice(0, 6)}`}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={connectMidi} className="hw-btn inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-zinc-700 text-zinc-300" title={midiInputs.join(', ') || 'Połącz kontroler MIDI (np. DDJ-FLX4)'}>
            <Usb className="w-3.5 h-3.5" /> {midiInputs.length ? `MIDI: ${midiInputs[0].slice(0, 18)}` : 'Połącz MIDI'}
          </button>
          <button
            type="button"
            onClick={() => {
              setLearning((l) => !l);
              setLearnTarget(null);
            }}
            className={`hw-btn px-2 py-1.5 rounded-md border ${learning ? 'border-cyan-400 text-cyan-300 bg-cyan-500/10' : 'border-zinc-700 text-zinc-400'}`}
          >
            MIDI LEARN{learning ? (learnTarget ? `: ${learnTarget}` : ' — kliknij element') : ''}
          </button>
          {learning && Object.keys(midiMap).length > 0 && (
            <button type="button" onClick={() => { setMidiMap({}); localStorage.removeItem(MIDI_KEY); }} className="text-[10px] text-zinc-500 hover:text-rose-400">
              wyczyść mapowanie ({Object.keys(midiMap).length})
            </button>
          )}
          <span className="flex-1" />
          <span className="inline-flex items-center gap-1 text-[10px] text-zinc-500" title="Skróty: Shift = SHIFT, Z/M = PLAY deck 1/2, A/K = CUE deck 1/2">
            <Keyboard className="w-3.5 h-3.5" /> Shift · Z/M play · A/K cue
          </span>
        </div>

        {/* screen */}
        <div className={`grid gap-2 ${view === 'big' ? 'grid-cols-1' : 'grid-cols-1 xl:grid-cols-[1fr_minmax(320px,0.9fr)_1fr]'}`}>
          <DeckScreen engine={engine} deck={0} tall={view === 'big'} zoomSec={view === 'big' ? 10 : 8} />
          {view === 'normal' && <Browser engine={engine} onFiles={onFiles} />}
          <DeckScreen engine={engine} deck={1} tall={view === 'big'} zoomSec={view === 'big' ? 10 : 8} />
          {view === 'big' && <Browser engine={engine} onFiles={onFiles} />}
        </div>

        {/* hardware controller (auto-scaled to fit tablets) */}
        <ScaleToFit baseWidth={1240}>
          <div
            className="relative w-[1240px] rounded-[26px] border border-black shadow-[0_20px_50px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)] grid grid-cols-[1fr_auto_1fr]"
            style={{ background: 'linear-gradient(180deg,#232427 0%,#1a1b1e 100%)' }}
          >
            {!engine.ready && (
              <div className="absolute inset-0 z-30 rounded-[26px] bg-black/70 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3">
                <button type="button" onClick={start} disabled={starting} className="hw-btn inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#ff9a3c] text-black font-bold text-sm shadow-[0_0_30px_rgba(255,140,40,0.6)]">
                  <Power className="w-4 h-4" /> {starting ? 'Uruchamianie silnika…' : 'Włącz kontroler DJ'}
                </button>
                <p className="text-xs text-zinc-400 max-w-md text-center">Przeglądarka wymaga kliknięcia, aby uruchomić audio. Załadujemy 2 utwory demo i sampler z one-shotami.</p>
              </div>
            )}
            <DeckPanel engine={engine} i={0} shift={shiftFor(0)} setShift={(v) => setDeckShift((s) => [v, s[1]])} />
            <MixerPanel engine={engine} shift={anyShift} onToast={onToast} onViewToggle={() => setView((v) => (v === 'big' ? 'normal' : 'big'))} />
            <DeckPanel engine={engine} i={1} shift={shiftFor(1)} setShift={(v) => setDeckShift((s) => [s[0], v])} />
          </div>
        </ScaleToFit>

        {/* AI loop lab + sampler */}
        <div className="grid grid-cols-1 2xl:grid-cols-[1.6fr_1fr] gap-4">
          <AiLoopLab engine={engine} studioSteps={studioSteps} studioBpm={studioBpm} onToast={onToast} externalLoop={externalLoop} />
          <SamplerBank engine={engine} onToast={onToast} />
        </div>

        <ClassicLibrary
          engine={engine}
          onToast={onToast}
          onEdit={(l) => {
            setExternalLoop({ loop: l, nonce: Date.now() });
            onToast(`„${l.title}” otwarty w AI Loop Lab.`);
          }}
        />

        <details className="bg-[#111317] border border-[#23262d] rounded-lg p-4 text-[11px] text-zinc-400">
          <summary className="cursor-pointer text-zinc-200 font-semibold text-xs">Ściąga funkcji kontrolera (SHIFT = druga funkcja w ramce)</summary>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-3 leading-relaxed">
            <div>
              <b className="text-zinc-200">Talerz</b>: środek (VINYL) = skrecz w przód/tył, krawędź = pitch bend, SHIFT + obrót = szybkie szukanie. Przy aktywnym IN/OUT ADJ talerz przesuwa punkt pętli.
              <br />
              <b className="text-zinc-200">CUE</b>: na pauzie ustawia punkt cue i odtwarza dopóki trzymasz; w trakcie grania wraca do cue. SHIFT+CUE = początek utworu.
              <br />
              <b className="text-zinc-200">BEAT SYNC</b>: synchronizacja tempa i fazy z MASTER; przytrzymaj = MASTER; SHIFT = zakres tempa ±6/10/16%/WIDE.
            </div>
            <div>
              <b className="text-zinc-200">Pady</b>: HOT CUE (SHIFT+pad usuwa) · KEYBOARD (hot cue w skali) · PAD FX1/2 (efekty momentowe: roll, echo, trans, brake, backspin) · BEAT JUMP (SHIFT ×4) · BEAT LOOP · SAMPLER · KEY SHIFT (+ KEY SYNC).
              <br />
              <b className="text-zinc-200">Pętle</b>: IN/OUT, 4 BEAT/EXIT, ◀/▶ = ½ / ×2 (bez pętli: poprzedni/następny cue), SHIFT: DEL / MEMORY.
            </div>
            <div>
              <b className="text-zinc-200">Mikser</b>: TRIM, 3-pasmowy EQ (kill −26 dB), CFX (filtr LPF/HPF + tryby SHIFT+SMART CFX), CUE słuchawkowe, MIC, SMART FADER (auto-sync + bass swap), krzywa crossfadera SCRATCH.
              <br />
              <b className="text-zinc-200">BEAT FX</b>: 9 efektów zsynchronizowanych z BPM, kanał 1/2/1&2, BEAT ◀▶ (SHIFT: AUTO / TAP), LEVEL/DEPTH, ON/OFF (SHIFT: RELEASE FX).
            </div>
          </div>
        </details>
      </div>
    </MidiCtx.Provider>
  );
}
