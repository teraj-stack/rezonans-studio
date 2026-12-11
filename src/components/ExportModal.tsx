import React, { useState } from 'react';
import { Download, FileAudio, FileMusic, X } from 'lucide-react';
import { encodeMidiFile, renderProjectToWav, triggerBlobDownload } from '../audio/exporters';
import {
  EnvelopeParams,
  RecordedMidiEvent,
  SequencerStep,
  SpatialParams,
  SynthParams,
  VstPlugin,
} from '../types/synth';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  synth: SynthParams;
  ampEnv: EnvelopeParams;
  filterEnv: EnvelopeParams;
  spatial: SpatialParams;
  vstRack: VstPlugin[];
  steps: SequencerStep[];
  bpm: number;
  swing: number;
  customIrBuffer: AudioBuffer | null;
  recordedMidi: RecordedMidiEvent[];
  lastLiveWav: Blob | null;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  projectName,
  synth,
  ampEnv,
  filterEnv,
  spatial,
  vstRack,
  steps,
  bpm,
  swing,
  customIrBuffer,
  recordedMidi,
  lastLiveWav,
}) => {
  const [exportSource, setExportSource] = useState<'loop' | 'tone'>('loop');
  const [bars, setBars] = useState<number>(2);
  const [toneSec, setToneSec] = useState<number>(4);
  const [bitDepth, setBitDepth] = useState<16 | 24>(24);
  const [rendering, setRendering] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  if (!open) return null;

  const safeSlug = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '') || 'rezonans-projekt';

  const handleExportWav = async () => {
    setRendering(true);
    setStatusMsg('Renderowanie pliku WAV z pełnym torem VST i przestrzenią 3D...');
    try {
      const blob = await renderProjectToWav({
        synth,
        ampEnv,
        filterEnv,
        spatial,
        vstRack,
        steps,
        bpm,
        swing,
        bars,
        exportSource,
        toneDurationSec: toneSec,
        bitDepth,
        customIrBuffer,
      });
      triggerBlobDownload(blob, `${safeSlug}-${bpm}bpm-${bitDepth}bit.wav`);
      setStatusMsg(`Zapisano plik WAV (${(blob.size / 1024).toFixed(0)} KB).`);
    } catch {
      setStatusMsg('Nie udało się wyrenderować pliku WAV.');
    } finally {
      setRendering(false);
    }
  };

  const handleExportMidi = (useRecorded: boolean) => {
    const blob = encodeMidiFile({
      steps,
      bpm,
      swing,
      bars,
      trackName: projectName,
      recordedEvents: useRecorded ? recordedMidi : undefined,
    });
    triggerBlobDownload(blob, `${safeSlug}-${bpm}bpm.mid`);
    setStatusMsg(`Zapisano plik Standard MIDI (${(blob.size / 1024).toFixed(1)} KB).`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Eksport Projektu WAV i MIDI"
    >
      <div className="w-full max-w-lg bg-[#11151e] border border-[#273042] rounded-lg p-5 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-[#1f2635] pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100 font-[var(--font-display)]">
              Eksport Projektu Dźwiękowego
            </h2>
            <p className="text-xs text-slate-400">
              Bezstratny rendering offline WAV (PCM) oraz zapis nutowy MIDI (.mid)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij okno eksportu"
            className="hw-btn p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1c2332]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source & Quality Settings */}
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-300">Źródło renderowania WAV</span>
            <div className="flex gap-1 bg-[#0b0d12] p-1 rounded border border-[#1e2430]">
              <button
                type="button"
                onClick={() => setExportSource('loop')}
                className={`hw-btn px-3 py-1 text-xs rounded whitespace-nowrap ${
                  exportSource === 'loop'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Pętla Sekwencera
              </button>
              <button
                type="button"
                onClick={() => setExportSource('tone')}
                className={`hw-btn px-3 py-1 text-xs rounded whitespace-nowrap ${
                  exportSource === 'tone'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Pojedynczy Ton ({synth.baseFrequency.toFixed(1)} Hz)
              </button>
            </div>
          </div>

          {exportSource === 'loop' ? (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300">Liczba taktów (pętli 16-krok.)</span>
              <div className="flex gap-1.5">
                {[1, 2, 4, 8].map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBars(b)}
                    className={`hw-btn px-3 py-1 text-xs font-mono rounded border ${
                      bars === b
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-[#0b0d12] text-slate-400 border-[#242b3a]'
                    }`}
                  >
                    {b} {b === 1 ? 'takt' : b < 5 ? 'takty' : 'taktów'}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-300">Czas trwania tonu (sekundy)</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={1}
                  max={12}
                  step={0.5}
                  value={toneSec}
                  onChange={(e) => setToneSec(parseFloat(e.target.value))}
                  className="studio-slider w-32"
                />
                <span className="font-mono tabular-nums text-xs text-amber-300 w-10 text-right">
                  {toneSec.toFixed(1)} s
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-300">Rozdzielczość PCM (44.1 kHz Stereo)</span>
            <div className="flex gap-1.5">
              {([16, 24] as (16 | 24)[]).map((bd) => (
                <button
                  key={bd}
                  type="button"
                  onClick={() => setBitDepth(bd)}
                  className={`hw-btn px-3 py-1 text-xs font-mono rounded border ${
                    bitDepth === bd
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                      : 'bg-[#0b0d12] text-slate-400 border-[#242b3a]'
                  }`}
                >
                  {bd}-bit WAV
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1f2635]">
          <button
            type="button"
            disabled={rendering}
            onClick={handleExportWav}
            className="hw-btn flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs whitespace-nowrap"
          >
            <FileAudio className="w-4 h-4" />
            {rendering ? 'Renderowanie...' : 'Eksportuj WAV'}
          </button>

          <button
            type="button"
            onClick={() => handleExportMidi(false)}
            className="hw-btn flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#1a2130] hover:bg-[#232c40] text-slate-100 border border-[#303c54] font-semibold text-xs whitespace-nowrap"
          >
            <FileMusic className="w-4 h-4 text-cyan-400" />
            Eksportuj MIDI (.mid)
          </button>
        </div>

        {/* Optional Live Session Exports */}
        {(lastLiveWav || recordedMidi.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1f2635] text-xs">
            <span className="text-slate-400">Nagranie sesji na żywo:</span>
            <div className="flex gap-2">
              {lastLiveWav && (
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(lastLiveWav, `${safeSlug}-sesja-live.wav`)}
                  className="hw-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35"
                >
                  <Download className="w-3.5 h-3.5" />
                  Pobierz WAV z sesji
                </button>
              )}
              {recordedMidi.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleExportMidi(true)}
                  className="hw-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/35"
                >
                  <Download className="w-3.5 h-3.5" />
                  MIDI z gry ({recordedMidi.length} nut)
                </button>
              )}
            </div>
          </div>
        )}

        {statusMsg && (
          <div className="text-xs font-mono text-amber-300 bg-[#0b0d12] border border-[#222a3a] rounded px-3 py-2">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
};
