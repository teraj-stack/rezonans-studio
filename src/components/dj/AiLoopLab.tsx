import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Music2, Play, Shuffle, Sparkles, Square, Wand2 } from 'lucide-react';
import { triggerBlobDownload, encodeWavFromAudioBuffer } from '../../audio/exporters';
import { DjEngine } from '../../dj/DjEngine';
import {
  AiLoop,
  buildProceduralLoop,
  DEFAULT_INSTRUMENT,
  DRUM_MAP,
  INSTRUMENTS,
  InstrumentId,
  LoopRole,
  mutateLoop,
  ROLE_LABEL,
  scaleFor,
} from '../../dj/loopModel';
import { loopToMidi, renderLoop } from '../../dj/loopSynth';
import { trackFromLoop } from '../../dj/trackFactory';
import { SequencerStep } from '../../types/synth';

const STYLE_CHIPS = [
  'chwytliwy house lead z organami',
  'ciężki boom bap, głęboki bas 808',
  'trap, dudniący 808 i rolki hi-hatów',
  'mroczne acid techno 303',
  'lo-fi hip hop, ciepłe akordy',
  'trance arpeggio, euforyczne',
  'drum & bass reese i breaki',
  'disco funk, basowy groove',
  'scratch-friendly vocal stab',
  'ambient pad, spokojny',
];
const KEYS = ['A moll', 'E moll', 'D moll', 'G moll', 'C moll', 'F moll', 'B moll', 'F# moll', 'C dur', 'G dur', 'D dur', 'F dur', 'A dur', 'E dur'];
const ROLES: LoopRole[] = ['lead', 'bass', 'arp', 'chords', 'pad', 'drums'];

interface Props {
  engine: DjEngine;
  studioSteps: SequencerStep[];
  studioBpm: number;
  onToast: (m: string) => void;
  externalLoop?: { loop: AiLoop; nonce: number } | null;
}

export function AiLoopLab({ engine, studioSteps, studioBpm, onToast, externalLoop }: Props) {
  const [prompt, setPrompt] = useState(STYLE_CHIPS[0]);
  const [bpm, setBpm] = useState(124);
  const [key, setKey] = useState('A moll');
  const [bars, setBars] = useState(2);
  const [roles, setRoles] = useState<Set<LoopRole>>(new Set(['lead', 'bass', 'drums']));
  const [loading, setLoading] = useState(false);
  const [loop, setLoop] = useState<AiLoop | null>(null);
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [history, setHistory] = useState<AiLoop[]>([]);
  const [selPart, setSelPart] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [engineNote, setEngineNote] = useState<string>('');
  const [repeats, setRepeats] = useState(8);
  const [slot, setSlot] = useState(0);
  const renderSeq = useRef(0);

  // keep BPM in sync with the master deck when idle
  useEffect(() => {
    const m = engine.getMasterIndex();
    if (m !== null && !loop) setBpm(Math.round(engine.effectiveBpm(m)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.version]);

  const rerender = useCallback(
    async (l: AiLoop) => {
      const seq = ++renderSeq.current;
      const buf = await renderLoop(l);
      if (seq !== renderSeq.current) return;
      setBuffer(buf);
      if (previewing) engine.preview(buf, true);
    },
    [engine, previewing]
  );

  const applyLoop = useCallback(
    (l: AiLoop, addHistory = true) => {
      setLoop(l);
      setSelPart((prev) => (l.parts.find((p) => p.id === prev) ? prev : l.parts[0]?.id ?? null));
      if (addHistory) setHistory((h) => [l, ...h.filter((x) => x.id !== l.id)].slice(0, 12));
      void rerender(l);
    },
    [rerender]
  );

  const generate = async () => {
    setLoading(true);
    setEngineNote('');
    const roleList = ROLES.filter((r) => roles.has(r));
    try {
      const res = await fetch('/api/generate-loop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, bpm, key, bars, roles: roleList, seed: Date.now() }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { loop: AiLoop; engine: string; note?: string };
      applyLoop(data.loop);
      setEngineNote(data.engine === 'gemini' ? `Wygenerowano przez ${data.loop.model}` : data.note || 'Lokalny kompozytor proceduralny');
    } catch (e) {
      const l = buildProceduralLoop({ prompt, bpm, key, bars, roles: roleList, seed: Date.now() });
      applyLoop(l);
      setEngineNote(`Serwer AI niedostępny (${e instanceof Error ? e.message : 'błąd'}) — pętla z lokalnego kompozytora.`);
    } finally {
      setLoading(false);
    }
  };

  const variation = () => {
    if (!loop) return;
    applyLoop(mutateLoop(loop, 0.35));
  };

  const importStudio = () => {
    const notes = studioSteps
      .map((s, i) => (s.active ? { step: i, midi: s.noteMidi, len: Math.max(1, Math.round(s.gate * 2)), vel: s.accent ? 1 : s.velocity } : null))
      .filter((n): n is NonNullable<typeof n> => !!n);
    const base: AiLoop =
      loop ?? { id: `loop-studio-${Date.now()}`, title: 'Linia ze Studia', description: 'Import z 16-krokowego sekwencera Studio', bpm: studioBpm, key, bars: 1, parts: [] };
    const totalSteps = base.bars * 16;
    const tiled = [] as typeof notes;
    for (let off = 0; off < totalSteps; off += 16) notes.forEach((n) => tiled.push({ ...n, step: n.step + off }));
    const part = { id: `bass-studio-${Date.now()}`, role: 'bass' as LoopRole, instrument: 'acid' as InstrumentId, notes: tiled, gain: 1 };
    applyLoop({ ...base, bpm: loop ? base.bpm : studioBpm, parts: [...base.parts.filter((p) => !p.id.startsWith('bass-studio')), part] });
    onToast('Zaimportowano linię basu z sekwencera Studio do Loop Lab.');
  };

  const updatePart = (id: string, patch: Partial<AiLoop['parts'][number]>) => {
    if (!loop) return;
    const next = { ...loop, parts: loop.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
    applyLoop(next, false);
  };

  const togglePreview = () => {
    if (previewing) {
      engine.preview(null);
      setPreviewing(false);
    } else if (buffer) {
      void engine.init().then(() => {
        engine.preview(buffer, true);
        setPreviewing(true);
      });
    }
  };

  useEffect(() => () => engine.preview(null), [engine]);

  useEffect(() => {
    if (externalLoop) {
      applyLoop({ ...externalLoop.loop, parts: externalLoop.loop.parts.map((p) => ({ ...p, notes: p.notes.map((n) => ({ ...n })) })) });
      setEngineNote('Załadowano z klasycznej biblioteki — możesz edytować warstwy i nuty.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalLoop?.nonce]);

  const sendToDeck = async (i: 0 | 1) => {
    if (!loop || !buffer) return;
    await engine.init();
    const t = await trackFromLoop(loop, buffer, repeats);
    engine.addTrack(t);
    engine.loadTrack(i, t);
    onToast(`Pętla „${loop.title}” załadowana na DECK ${i + 1} (${loop.bars * repeats} taktów).`);
  };

  const sendToLibrary = async () => {
    if (!loop || !buffer) return;
    const t = await trackFromLoop(loop, buffer, repeats);
    engine.addTrack(t);
    onToast(`Dodano „${loop.title}” do biblioteki.`);
  };

  const sendToSampler = () => {
    if (!loop || !buffer) return;
    engine.setSamplerSlot(slot, { name: loop.title, buffer, kind: 'loop', bpm: loop.bpm, gain: 0.9 });
    onToast(`Pętla przypisana do slotu samplera ${slot + 1} (synchronizacja z MASTER BPM).`);
  };

  const part = loop?.parts.find((p) => p.id === selPart) ?? null;

  // piano-roll rows
  const rows = useMemo(() => {
    if (!part || !loop) return [] as number[];
    if (part.role === 'drums') return [49, 51, 46, 42, 39, 38, 37, 36];
    const { root, scale } = scaleFor(loop.key);
    const ms = part.notes.map((n) => n.midi);
    const lo = Math.min(...(ms.length ? ms : [60])) - 3;
    const hi = Math.max(...(ms.length ? ms : [72])) + 3;
    const out: number[] = [];
    for (let m = Math.max(24, Math.min(lo, hi - 14)); m <= Math.min(96, Math.max(hi, lo + 14)); m++) {
      if (scale.includes((((m - root) % 12) + 12) % 12)) out.push(m);
    }
    return out.reverse();
  }, [part, loop]);

  const toggleCell = (midi: number, step: number) => {
    if (!part || !loop) return;
    const exists = part.notes.find((n) => n.step === step && n.midi === midi);
    const notes = exists
      ? part.notes.filter((n) => n !== exists)
      : [...part.notes, { step, midi, len: part.role === 'drums' ? 1 : part.role === 'pad' ? 8 : 2, vel: 0.85 }];
    updatePart(part.id, { notes });
  };

  const noteName = (m: number) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][m % 12] + (Math.floor(m / 12) - 1);
  const totalSteps = (loop?.bars ?? bars) * 16;

  return (
    <section className="bg-[#111317] border border-[#23262d] rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100 font-[var(--font-display)] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#ff9a3c]" /> AI Loop Lab — syntezowane pętle i krótkie linie melodyczne
          </h2>
          <p className="text-[11px] text-zinc-500">Gemini komponuje nuty na siatce 1/16, silnik Rezonans syntezuje je offline w idealnie zapętlony bufor.</p>
        </div>
        {engineNote && <span className="text-[10px] font-mono text-zinc-400 max-w-[420px] text-right">{engineNote}</span>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5 space-y-2">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={2}
            className="w-full bg-[#0a0b0d] border border-[#2a2e36] rounded-md px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#ff9a3c]"
            placeholder="Opisz pętlę: styl, nastrój, instrumenty…"
            aria-label="Opis pętli dla AI"
          />
          <div className="flex flex-wrap gap-1">
            {STYLE_CHIPS.map((c) => (
              <button key={c} type="button" onClick={() => setPrompt(c)} className="hw-btn text-[10px] px-2 py-0.5 rounded-full border border-[#2a2e36] text-zinc-400 hover:text-zinc-100 hover:border-zinc-500">
                {c}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <label className="flex flex-col gap-1 text-zinc-500">
              BPM
              <input type="number" min={60} max={180} value={bpm} onChange={(e) => setBpm(Math.max(60, Math.min(180, Number(e.target.value) || 120)))} className="bg-[#0a0b0d] border border-[#2a2e36] rounded px-2 py-1 text-zinc-100 font-mono" />
            </label>
            <label className="flex flex-col gap-1 text-zinc-500">
              Tonacja
              <select value={key} onChange={(e) => setKey(e.target.value)} className="bg-[#0a0b0d] border border-[#2a2e36] rounded px-2 py-1 text-zinc-100">
                {KEYS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-zinc-500">
              Długość
              <select value={bars} onChange={(e) => setBars(Number(e.target.value))} className="bg-[#0a0b0d] border border-[#2a2e36] rounded px-2 py-1 text-zinc-100">
                {[1, 2, 4, 8].map((b) => (
                  <option key={b} value={b}>
                    {b} takt{b === 1 ? '' : b < 5 ? 'y' : 'ów'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() =>
                  setRoles((prev) => {
                    const n = new Set(prev);
                    if (n.has(r)) n.delete(r);
                    else n.add(r);
                    return n.size ? n : prev;
                  })
                }
                className={`hw-btn text-[11px] px-2.5 py-1 rounded border ${roles.has(r) ? 'border-[#ff9a3c] text-[#ffb46a] bg-[#ff9a3c]/10' : 'border-[#2a2e36] text-zinc-500'}`}
              >
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={generate} disabled={loading} className="hw-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold bg-[#ff9a3c] text-black hover:bg-[#ffae5c] disabled:opacity-60">
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              {loading ? 'AI komponuje…' : 'Generuj pętlę AI'}
            </button>
            <button type="button" onClick={variation} disabled={!loop} className="hw-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs border border-[#2a2e36] text-zinc-300 disabled:opacity-40">
              <Shuffle className="w-3.5 h-3.5" /> Wariacja
            </button>
            <button type="button" onClick={importStudio} className="hw-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs border border-[#2a2e36] text-zinc-300" title="Wczytaj aktywną linię 16-krokowego sekwencera z zakładki Studio">
              <Music2 className="w-3.5 h-3.5" /> Linia ze Studia
            </button>
          </div>
          {history.length > 1 && (
            <div className="pt-1">
              <div className="text-[10px] text-zinc-500 mb-1">Historia pętli</div>
              <div className="flex flex-wrap gap-1">
                {history.map((h) => (
                  <button key={h.id} type="button" onClick={() => applyLoop(h, false)} className={`text-[10px] px-2 py-0.5 rounded border ${loop?.id === h.id ? 'border-[#ff9a3c] text-[#ffb46a]' : 'border-[#2a2e36] text-zinc-400'}`}>
                    {h.title.slice(0, 22)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 space-y-2">
          {!loop ? (
            <div className="h-full min-h-[200px] flex items-center justify-center border border-dashed border-[#2a2e36] rounded-md text-xs text-zinc-500 text-center px-6">
              Wygeneruj pętlę AI albo zaimportuj linię ze Studia. Każdą warstwę możesz edytować w siatce, zmienić instrument, a gotową pętlę wysłać na deck, do samplera lub wyeksportować.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-zinc-100 truncate">{loop.title}</div>
                  <div className="text-[10px] text-zinc-500 truncate">
                    {loop.key} · {loop.bpm} BPM · {loop.bars} takt(y) · {loop.description}
                  </div>
                </div>
                <button type="button" onClick={togglePreview} disabled={!buffer} className={`hw-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold border ${previewing ? 'bg-[#39e36b] text-black border-[#39e36b]' : 'border-[#2a2e36] text-zinc-200'}`}>
                  {previewing ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                  {previewing ? 'Stop' : 'Odsłuch'}
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {loop.parts.map((p) => (
                  <div key={p.id} className={`flex items-center gap-1 rounded border px-1.5 py-1 ${p.id === selPart ? 'border-[#ff9a3c] bg-[#ff9a3c]/10' : 'border-[#2a2e36]'}`}>
                    <button type="button" onClick={() => setSelPart(p.id)} className="text-[11px] text-zinc-100 font-medium">
                      {ROLE_LABEL[p.role]}
                    </button>
                    <select
                      value={p.instrument}
                      onChange={(e) => updatePart(p.id, { instrument: e.target.value as InstrumentId })}
                      className="bg-transparent text-[10px] text-zinc-400 border-none focus:outline-none"
                      aria-label={`Instrument: ${ROLE_LABEL[p.role]}`}
                    >
                      {INSTRUMENTS.filter((i) => (p.role === 'drums' ? i.roles.includes('drums') : !i.roles.includes('drums'))).map((i) => (
                        <option key={i.id} value={i.id} className="bg-[#111317]">
                          {i.label}
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={() => updatePart(p.id, { muted: !p.muted })} className={`text-[9px] font-bold px-1 rounded ${p.muted ? 'bg-rose-500/30 text-rose-300' : 'text-zinc-500'}`} title="Wycisz warstwę">
                      M
                    </button>
                  </div>
                ))}
                <select
                  value=""
                  onChange={(e) => {
                    const r = e.target.value as LoopRole;
                    if (!r) return;
                    applyLoop({ ...loop, parts: [...loop.parts, { id: `${r}-${Date.now()}`, role: r, instrument: DEFAULT_INSTRUMENT[r], notes: [], gain: 1 }] }, false);
                  }}
                  className="bg-[#0a0b0d] border border-[#2a2e36] rounded text-[10px] text-zinc-400 px-1"
                  aria-label="Dodaj pustą warstwę"
                >
                  <option value="">+ warstwa</option>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </div>

              {part && (
                <div className="overflow-x-auto border border-[#22252c] rounded bg-[#0a0b0d]">
                  <div className="inline-block min-w-full">
                    {rows.map((m) => (
                      <div key={m} className="flex items-center">
                        <div className="w-14 shrink-0 text-[9px] font-mono text-zinc-500 px-1 sticky left-0 bg-[#0a0b0d]">{part.role === 'drums' ? DRUM_MAP[m] ?? m : noteName(m)}</div>
                        {Array.from({ length: totalSteps }).map((_, s) => {
                          const n = part.notes.find((x) => x.midi === m && x.step <= s && s < x.step + x.len);
                          const isStart = n && n.step === s;
                          return (
                            <button
                              key={s}
                              type="button"
                              onClick={() => toggleCell(m, n ? n.step : s)}
                              className="h-[13px] shrink-0 border-r border-b"
                              style={{
                                width: totalSteps > 64 ? 9 : 14,
                                borderColor: s % 16 === 15 ? '#3a3f49' : s % 4 === 3 ? '#22262d' : '#16191e',
                                background: n ? (isStart ? '#ff9a3c' : '#a8601f') : s % 8 < 4 ? '#0f1114' : '#0c0d10',
                                opacity: n ? 0.5 + n.vel * 0.5 : 1,
                              }}
                              aria-label={`${noteName(m)} krok ${s + 1}`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                <label className="flex items-center gap-1 text-zinc-500">
                  Powtórzeń na decku
                  <select value={repeats} onChange={(e) => setRepeats(Number(e.target.value))} className="bg-[#0a0b0d] border border-[#2a2e36] rounded px-1 py-0.5 text-zinc-100">
                    {[1, 4, 8, 16, 32].map((r) => (
                      <option key={r} value={r}>
                        ×{r}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={() => sendToDeck(0)} disabled={!buffer} className="hw-btn px-2.5 py-1 rounded border border-[#3aa0ff] text-[#7cc0ff] disabled:opacity-40">
                  → DECK 1
                </button>
                <button type="button" onClick={() => sendToDeck(1)} disabled={!buffer} className="hw-btn px-2.5 py-1 rounded border border-[#ff9a3c] text-[#ffb46a] disabled:opacity-40">
                  → DECK 2
                </button>
                <button type="button" onClick={sendToLibrary} disabled={!buffer} className="hw-btn px-2.5 py-1 rounded border border-[#2a2e36] text-zinc-300 disabled:opacity-40">
                  → Biblioteka
                </button>
                <span className="inline-flex items-center gap-1">
                  <select value={slot} onChange={(e) => setSlot(Number(e.target.value))} className="bg-[#0a0b0d] border border-[#2a2e36] rounded px-1 py-0.5 text-zinc-100" aria-label="Slot samplera">
                    {Array.from({ length: 16 }).map((_, k) => (
                      <option key={k} value={k}>
                        Slot {k + 1} {k < 8 ? '(D1)' : '(D2)'}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={sendToSampler} disabled={!buffer} className="hw-btn px-2.5 py-1 rounded border border-fuchsia-500 text-fuchsia-300 disabled:opacity-40">
                    → Sampler
                  </button>
                </span>
                <span className="flex-1" />
                <button type="button" onClick={() => buffer && triggerBlobDownload(encodeWavFromAudioBuffer(buffer, 24), `${loop.title.replace(/\W+/g, '_')}_${loop.bpm}bpm.wav`)} disabled={!buffer} className="hw-btn inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#2a2e36] text-zinc-300 disabled:opacity-40">
                  <Download className="w-3 h-3" /> WAV
                </button>
                <button type="button" onClick={() => triggerBlobDownload(loopToMidi(loop), `${loop.title.replace(/\W+/g, '_')}_${loop.bpm}bpm.mid`)} className="hw-btn inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#2a2e36] text-zinc-300">
                  <Download className="w-3 h-3" /> MIDI
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
