import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Circle,
  Download,
  FileMusic,
  Layers,
  Mic,
  Pause,
  Play,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Square,
  Music2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  GeneratedMusicComposition,
  base64ToArrayBuffer,
  renderAiCompositionToTrack,
} from '../audio/aiTrackRenderer';
import { AudioEngine } from '../audio/AudioEngine';
import { encodeMidiFile, encodeWavFromAudioBuffer, triggerBlobDownload } from '../audio/exporters';
import {
  AiAudioAnalysis,
  RecordingAcousticMetrics,
  SeparatedMelodicLine,
  audioBufferToCompactWavBase64,
  computeAcousticMetrics,
} from '../audio/recordingAnalysis';
import { midiToFreq } from '../data/bassPresets';
import { RecordedMidiEvent, SequencerStep } from '../types/synth';

interface AudioRecorderAnalyzerProps {
  audioEngine: AudioEngine;
  onLoadLineToSequencer: (steps: SequencerStep[], bpm: number, lineName: string) => void;
}

type RecordSource = 'synth' | 'mic';

const ROLE_META: Record<string, { label: string; accent: string; barBg: string }> = {
  'sub-bass': {
    label: 'Sub-Bas',
    accent: 'text-amber-300',
    barBg: 'bg-amber-500',
  },
  lead: {
    label: 'Melodia Główna',
    accent: 'text-cyan-300',
    barBg: 'bg-cyan-400',
  },
  harmony: {
    label: 'Harmonia',
    accent: 'text-emerald-300',
    barBg: 'bg-emerald-400',
  },
  rhythm: {
    label: 'Linia Rytmiczna',
    accent: 'text-rose-300',
    barBg: 'bg-rose-400',
  },
};

const AI_MUSIC_PRESETS = [
  {
    label: 'Sub-Bas Dub',
    bpm: 118,
    key: 'A moll',
    durationSec: 12,
    prompt: 'Głęboki, hipnotyczny dub techno z pulsującym sub-basem 49 Hz, przestrzennymi akordami z echem i minimalistyczną perkusją',
  },
  {
    label: 'Ambient Kliniczny',
    bpm: 84,
    key: 'D moll',
    durationSec: 16,
    prompt: 'Spokojny, ciepły ambient terapeutyczny z miękkim sub-basem, kojącymi akordami pad i delikatną krystaliczną melodią',
  },
  {
    label: 'Dark Synthwave',
    bpm: 112,
    key: 'C moll',
    durationSec: 12,
    prompt: 'Kinowy dark synthwave lat 80., analogowy bas arpeggio, wyrazista melodia lead i mocna stopa z werblem',
  },
  {
    label: 'Hipnotyczne Techno',
    bpm: 126,
    key: 'F moll',
    durationSec: 12,
    prompt: 'Ciemne, transowe techno klubowe, potężna stopa 4/4, głęboki pulsujący sub-bas i surowy motyw syntezatorowy',
  },
  {
    label: 'Rezonans 432 Hz',
    bpm: 72,
    key: 'E moll',
    durationSec: 16,
    prompt: 'Medytacyjny rezonans niskich częstotliwości, powolne fale harmoniczne, głębokie wibracje membrany i subtelny puls',
  },
];

export const AudioRecorderAnalyzer: React.FC<AudioRecorderAnalyzerProps> = ({
  audioEngine,
  onLoadLineToSequencer,
}) => {
  const [recordSource, setRecordSource] = useState<RecordSource>('synth');
  const [isRecording, setIsRecording] = useState(false);
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [recordingName, setRecordingName] = useState<string>('Brak nagrania');

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [wavBlob, setWavBlob] = useState<Blob | null>(null);
  const [metrics, setMetrics] = useState<RecordingAcousticMetrics | null>(null);

  // Playback state
  const [isPlayingRec, setIsPlayingRec] = useState(false);
  const [loopRec, setLoopRec] = useState(true);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [activeBandLineId, setActiveBandLineId] = useState<string | null>(null);

  // AI Analysis & Separated Melodic Lines state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AiAudioAnalysis | null>(null);

  // AI Music Generation state (simulates uploading a full generated audio track)
  const [genPrompt, setGenPrompt] = useState<string>(AI_MUSIC_PRESETS[0].prompt);
  const [genBpm, setGenBpm] = useState<number>(AI_MUSIC_PRESETS[0].bpm);
  const [genKey, setGenKey] = useState<string>(AI_MUSIC_PRESETS[0].key);
  const [genDuration, setGenDuration] = useState<number>(AI_MUSIC_PRESETS[0].durationSec);
  const [genEngineMode, setGenEngineMode] = useState<'auto' | 'composer' | 'lyria'>('auto');
  const [autoSeparateGenerated, setAutoSeparateGenerated] = useState<boolean>(true);
  const [isGeneratingMusic, setIsGeneratingMusic] = useState<boolean>(false);
  const [genStatusNote, setGenStatusNote] = useState<string | null>(null);

  // Separated MIDI lines playback state
  const [playingLineMode, setPlayingLineMode] = useState<'none' | 'single' | 'mix'>('none');
  const [playingLineId, setPlayingLineId] = useState<string | null>(null);
  const [linePlayheadSec, setLinePlayheadSec] = useState(0);
  const [mutedLines, setMutedLines] = useState<Set<string>>(() => new Set());
  const [soloLineId, setSoloLineId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Mic recording refs
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number>(0);
  const recStartPerfRef = useRef<number>(0);

  // Playback tracking refs
  const playStartAudioCtxSecRef = useRef<number>(0);
  const playOffsetSecRef = useRef<number>(0);
  const isPlayingRecRef = useRef(false);
  const loopRecRef = useRef(loopRec);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const metricsRef = useRef<RecordingAcousticMetrics | null>(null);

  // Melodic line playback timer refs
  const lineTimersRef = useRef<number[]>([]);
  const lineAnimRafRef = useRef<number>(0);

  isPlayingRecRef.current = isPlayingRec;
  loopRecRef.current = loopRec;
  audioBufferRef.current = audioBuffer;
  metricsRef.current = metrics;

  const stopMelodicLinePlayback = useCallback(() => {
    lineTimersRef.current.forEach((id) => window.clearTimeout(id));
    lineTimersRef.current = [];
    cancelAnimationFrame(lineAnimRafRef.current);
    setPlayingLineMode('none');
    setPlayingLineId(null);
    setLinePlayheadSec(0);
  }, []);

  const stopRecordingPlayback = useCallback(() => {
    audioEngine.stopBufferPlayback();
    setIsPlayingRec(false);
    setActiveBandLineId(null);
  }, [audioEngine]);

  useEffect(() => {
    return () => {
      window.clearInterval(recTimerRef.current);
      stopMelodicLinePlayback();
      audioEngine.stopBufferPlayback();
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [audioEngine, stopMelodicLinePlayback]);

  // Helper to commit any decoded AudioBuffer into player + DSP analyzer
  const loadDecodedBuffer = useCallback(
    (buf: AudioBuffer, name: string, existingWav?: Blob) => {
      stopRecordingPlayback();
      stopMelodicLinePlayback();
      setAudioBuffer(buf);
      setRecordingName(name);
      setPlayheadSec(0);
      playOffsetSecRef.current = 0;
      setAnalysis(null);
      setAnalysisError(null);
      setMutedLines(new Set());
      setSoloLineId(null);

      const computed = computeAcousticMetrics(buf);
      setMetrics(computed);
      setWavBlob(existingWav || encodeWavFromAudioBuffer(buf, 16));
    },
    [stopMelodicLinePlayback, stopRecordingPlayback]
  );

  // Start / Stop Recording (Synth Bus OR Microphone)
  const handleToggleRecord = async () => {
    setAnalysisError(null);

    if (!isRecording) {
      stopRecordingPlayback();
      stopMelodicLinePlayback();

      if (recordSource === 'synth') {
        await audioEngine.startLiveRecording();
        recStartPerfRef.current = performance.now();
        setRecordElapsed(0);
        setIsRecording(true);
        recTimerRef.current = window.setInterval(() => {
          setRecordElapsed((performance.now() - recStartPerfRef.current) / 1000);
        }, 60);
      } else {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          micStreamRef.current = stream;
          micChunksRef.current = [];
          const recorder = new MediaRecorder(stream);
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) micChunksRef.current.push(ev.data);
          };
          recorder.onstop = async () => {
            stream.getTracks().forEach((t) => t.stop());
            micStreamRef.current = null;
            const blob = new Blob(micChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
            try {
              const ab = await blob.arrayBuffer();
              const decoded = await audioEngine.decodeAudioDataBuffer(ab);
              loadDecodedBuffer(decoded, `Nagranie Mikrofonowe (${decoded.duration.toFixed(1)}s)`);
            } catch {
              setAnalysisError('Nie udało się zdekodować nagrania z mikrofonu.');
            }
          };
          mediaRecRef.current = recorder;
          recorder.start();
          recStartPerfRef.current = performance.now();
          setRecordElapsed(0);
          setIsRecording(true);
          recTimerRef.current = window.setInterval(() => {
            setRecordElapsed((performance.now() - recStartPerfRef.current) / 1000);
          }, 60);
        } catch {
          setAnalysisError('Brak dostępu do mikrofonu. Zezwól na użycie mikrofonu lub przełącz źródło na Syntezator.');
        }
      }
    } else {
      window.clearInterval(recTimerRef.current);
      setIsRecording(false);
      if (recordSource === 'synth') {
        const res = audioEngine.stopLiveRecordingWithBuffer(16);
        if (res && res.audioBuffer.duration > 0.08) {
          loadDecodedBuffer(
            res.audioBuffer,
            `Nagranie Syntezatora (${res.audioBuffer.duration.toFixed(1)}s)`,
            res.blob
          );
        } else {
          setAnalysisError('Nagranie jest zbyt krótkie. Zagraj na padach, klawiaturze lub uruchom pętlę podczas nagrywania.');
        }
      } else if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      }
    }
  };

  const handleUploadAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAnalysisError(null);
    try {
      const ab = await file.arrayBuffer();
      const decoded = await audioEngine.decodeAudioDataBuffer(ab);
      loadDecodedBuffer(decoded, file.name);
    } catch {
      setAnalysisError('Nie udało się odczytać pliku audio. Wybierz plik WAV, MP3, OGG lub WebM.');
    } finally {
      e.target.value = '';
    }
  };

  // Generate a complete AI audio track (Google Lyria 3 or Gemini 3.5 AI Composer + Offline Studio DSP)
  // and inject it through the exact same pipeline as uploading an audio file
  const handleGenerateMusicTrack = async () => {
    const cleanPrompt = genPrompt.trim();
    if (!cleanPrompt || isGeneratingMusic || isRecording) return;

    setIsGeneratingMusic(true);
    setAnalysisError(null);
    setGenStatusNote('Komponuję i renderuję utwór AI (44.1 kHz Stereo)...');

    try {
      const response = await fetch('/api/generate-music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          bpm: genBpm,
          musicalKey: genKey,
          durationSec: genDuration,
          engineMode: genEngineMode,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `Błąd generatora muzyki AI (HTTP ${response.status}).`);
      }

      if (payload.engine === 'lyria-3' && payload.audioBase64) {
        const ab = base64ToArrayBuffer(payload.audioBase64);
        const decoded = await audioEngine.decodeAudioDataBuffer(ab);
        const trackTitle = `${payload.title || 'Utwór Lyria 3 AI'} (${decoded.duration.toFixed(1)}s)`;
        loadDecodedBuffer(decoded, trackTitle);
        setGenStatusNote(`Wygenerowano i wgrano natywny utwór Google ${payload.model || 'Lyria 3'} — gotowy do odtwarzania i analizy!`);
      } else if (payload.engine === 'gemini-composer' && payload.composition) {
        const composition = payload.composition as GeneratedMusicComposition;
        setGenStatusNote('Renderuję wielościeżkowy miks stereo w studiu DSP...');
        const rendered = await renderAiCompositionToTrack(composition, Number(payload.durationSec) || genDuration);
        const trackTitle = `AI: ${composition.title || 'Wygenerowany Utwór'} (${genBpm} BPM · ${genKey})`;
        loadDecodedBuffer(rendered.audioBuffer, trackTitle, rendered.wavBlob);
        if (autoSeparateGenerated) {
          setAnalysis(composition);
        }
        const fallbackHint = payload.lyriaFallbackReason ? ` · ${payload.lyriaFallbackReason}` : '';
        setGenStatusNote(
          `Wgrano utwór AI (${payload.model || 'Gemini 3.5'} + DSP 44.1 kHz Stereo · ${rendered.audioBuffer.duration.toFixed(1)}s)${fallbackHint}`
        );
      } else {
        throw new Error('Serwer nie zwrócił danych audio ani kompozycji.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Nie udało się wygenerować utworu AI.';
      setAnalysisError(msg);
      setGenStatusNote(null);
    } finally {
      setIsGeneratingMusic(false);
    }
  };

  // Start / Stop Animated Playback of Recorded Audio (Full mix OR Bandpass Isolated Stem)
  const startPlayback = async (
    offset = playheadSec,
    bandFilter: { minHz: number; maxHz: number } | null = null,
    bandLineId: string | null = null
  ) => {
    if (!audioBuffer) return;
    stopMelodicLinePlayback();
    const startOffset = offset >= audioBuffer.duration - 0.05 ? 0 : offset;
    playOffsetSecRef.current = startOffset;
    setActiveBandLineId(bandLineId);
    setIsPlayingRec(true);

    const ctxStart = await audioEngine.playAudioBuffer({
      buffer: audioBuffer,
      offsetSec: startOffset,
      loop: loopRec,
      bandFilter,
      onEnded: () => {
        if (!loopRecRef.current) {
          setIsPlayingRec(false);
          setActiveBandLineId(null);
          setPlayheadSec(0);
          playOffsetSecRef.current = 0;
        }
      },
    });
    playStartAudioCtxSecRef.current = ctxStart;
  };

  const handleTogglePlayRec = async () => {
    if (!audioBuffer) return;
    if (isPlayingRec && activeBandLineId === null) {
      stopRecordingPlayback();
    } else {
      await startPlayback(playheadSec, null, null);
    }
  };

  // High-DPI Animated Waveform & Live Spectral Playhead Canvas
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const renderFrame = (nowMs: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(240, Math.floor(rect.width));
      const h = Math.max(118, Math.floor(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Studio dark display background
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, w, h);

      // Calibration grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 8; i++) {
        const x = Math.round((w / 8) * i) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, h / 2 + 0.5);
      ctx.lineTo(w, h / 2 + 0.5);
      ctx.stroke();

      const tel = audioEngine.getTelemetry();
      const buf = audioBufferRef.current;
      const m = metricsRef.current;

      if (isRecording) {
        // Live recording animated oscilloscope ribbon
        const td = tel.timeDomain;
        ctx.beginPath();
        const step = Math.max(1, Math.floor(td.length / 240));
        for (let i = 0; i < 240; i++) {
          const val = td[i * step] || 0;
          const x = (i / 239) * w;
          const y = h / 2 - val * (h * 0.44);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.35)';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else if (buf && m) {
        // Compute accurate animated playhead
        let curSec = playOffsetSecRef.current;
        if (isPlayingRecRef.current) {
          const elapsed = Math.max(0, audioEngine.getCurrentAudioTime() - playStartAudioCtxSecRef.current);
          const raw = playOffsetSecRef.current + elapsed;
          curSec = loopRecRef.current ? raw % buf.duration : Math.min(buf.duration, raw);
          setPlayheadSec(curSec);
        }

        const progress = buf.duration > 0 ? curSec / buf.duration : 0;
        const playX = progress * w;

        // Live animated FFT energy veil during playback
        if (isPlayingRecRef.current) {
          const bars = 40;
          const bw = w / bars;
          ctx.fillStyle = activeBandLineId
            ? 'rgba(34, 211, 238, 0.14)'
            : 'rgba(245, 158, 11, 0.11)';
          for (let i = 0; i < bars; i++) {
            const idx = Math.min(tel.frequencyData.length - 1, Math.floor(Math.pow(i / bars, 1.5) * 200) + 1);
            const mag = (tel.frequencyData[idx] || 0) / 255;
            const bh = mag * h * 0.72;
            ctx.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
          }
        }

        // Draw waveform peaks with active animated glow ahead/behind playhead
        const peaks = m.waveformPeaks;
        const barW = w / peaks.length;
        const energyBoost = isPlayingRecRef.current ? 1 + tel.rms * 0.55 : 1;

        for (let i = 0; i < peaks.length; i++) {
          const x = i * barW;
          const distFromPlay = Math.abs(x - playX);
          const nearHead = isPlayingRecRef.current && distFromPlay < 28 ? 1 + (1 - distFromPlay / 28) * 0.35 : 1;
          const ampH = Math.max(3, Math.min(h * 0.45, peaks[i] * h * 0.43 * energyBoost * nearHead));
          const played = x <= playX;

          if (played) {
            ctx.fillStyle = activeBandLineId ? '#22d3ee' : '#f59e0b';
          } else {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.34)';
          }
          ctx.fillRect(x + 0.5, h / 2 - ampH, Math.max(1.5, barW - 1.5), ampH * 2);
        }

        // Playhead laser line & glowing cursor
        ctx.strokeStyle = activeBandLineId ? '#67e8f9' : '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(playX, 0);
        ctx.lineTo(playX, h);
        ctx.stroke();

        // Subtle pulse ring at playhead center when playing
        if (isPlayingRecRef.current) {
          const pulseR = 4 + tel.bassEnergy * 10 + Math.sin(nowMs * 0.015) * 1.5;
          ctx.beginPath();
          ctx.arc(playX, h / 2, pulseR, 0, Math.PI * 2);
          ctx.strokeStyle = activeBandLineId
            ? 'rgba(34, 211, 238, 0.75)'
            : 'rgba(251, 191, 36, 0.75)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      } else {
        // Idle waiting state
        ctx.fillStyle = '#475569';
        ctx.font = '12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          'Nagraj syntezator, mikrofon lub wczytaj plik audio, aby uruchomić analizę i separację linii',
          w / 2,
          h / 2 + 4
        );
      }

      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [activeBandLineId, audioEngine, isRecording]);

  // Scrubbing on waveform click
  const handleScrubCanvas = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!audioBuffer || isRecording) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nextSec = frac * audioBuffer.duration;
    setPlayheadSec(nextSec);
    playOffsetSecRef.current = nextSec;
    if (isPlayingRec) {
      const bandLine = analysis?.melodicLines.find((l) => l.id === activeBandLineId);
      await startPlayback(
        nextSec,
        bandLine ? { minHz: bandLine.freqMinHz, maxHz: bandLine.freqMaxHz } : null,
        activeBandLineId
      );
    }
  };

  // Call Server-Side Gemini AI Module (/api/analyze-audio)
  const handleAnalyzeWithAi = async () => {
    if (!audioBuffer || !metrics) return;
    setIsAnalyzing(true);
    setAnalysisError(null);
    try {
      const audioBase64 = await audioBufferToCompactWavBase64(audioBuffer);
      const response = await fetch('/api/analyze-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType: 'audio/wav',
          durationSec: audioBuffer.duration,
          acousticMetrics: {
            durationSec: metrics.durationSec,
            peakDb: metrics.peakDb,
            rmsDb: metrics.rmsDb,
            dynamicRangeDb: metrics.dynamicRangeDb,
            dominantPitchHz: metrics.dominantPitchHz,
            dominantNoteLabel: metrics.dominantNoteLabel,
            spectralCentroidHz: metrics.spectralCentroidHz,
            estimatedBpm: metrics.estimatedBpm,
            bandEnergy: metrics.bandEnergy,
          },
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || `Błąd serwera AI (HTTP ${response.status}).`);
      }
      if (!payload?.analysis) {
        throw new Error('Brak danych analizy w odpowiedzi serwera.');
      }
      setAnalysis(payload.analysis as AiAudioAnalysis);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Nie udało się połączyć z modułem AI.';
      setAnalysisError(msg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Play isolated separated melodic line(s) through the live synthesizer engine
  const playSeparatedLinesSynth = async (lines: SeparatedMelodicLine[], mode: 'single' | 'mix', singleId?: string) => {
    stopRecordingPlayback();
    stopMelodicLinePlayback();
    await audioEngine.ensureContext();

    const activeLines = lines.filter((l) => {
      if (mode === 'single') return l.id === singleId;
      if (soloLineId) return l.id === soloLineId;
      return !mutedLines.has(l.id);
    });

    if (activeLines.length === 0) return;

    let totalDur = audioBuffer ? audioBuffer.duration : 4;
    for (const line of activeLines) {
      for (const n of line.notes) {
        totalDur = Math.max(totalDur, n.startSec + n.durationSec + 0.15);
      }
    }

    setPlayingLineMode(mode);
    setPlayingLineId(singleId || null);

    const startPerf = performance.now();
    const timers: number[] = [];

    for (const line of activeLines) {
      for (const note of line.notes) {
        const delayMs = Math.max(0, Math.round(note.startSec * 1000));
        const tid = window.setTimeout(() => {
          const freq = midiToFreq(note.midi);
          if (line.role === 'rhythm') {
            audioEngine.triggerMembraneStrike({
              freq: Math.min(130, Math.max(32, freq)),
              velocity: Math.min(1, note.velocity),
              decaySec: Math.min(0.85, Math.max(0.22, note.durationSec)),
              punch: 0.85,
            });
          } else {
            audioEngine.triggerOneShot(freq, Math.max(0.09, note.durationSec * 0.92), note.velocity);
          }
        }, delayMs);
        timers.push(tid);
      }
    }

    const endTid = window.setTimeout(() => {
      stopMelodicLinePlayback();
    }, Math.round(totalDur * 1000) + 120);
    timers.push(endTid);
    lineTimersRef.current = timers;

    const anim = () => {
      const el = (performance.now() - startPerf) / 1000;
      setLinePlayheadSec(Math.min(totalDur, el));
      if (el < totalDur) {
        lineAnimRafRef.current = requestAnimationFrame(anim);
      }
    };
    lineAnimRafRef.current = requestAnimationFrame(anim);
  };

  // Convert a separated melodic line into 16 sequencer steps and send to main Synth Sequencer
  const handleSendLineToSequencer = (line: SeparatedMelodicLine) => {
    const targetBpm = Math.max(60, Math.min(180, Math.round(analysis?.estimatedBpm || metrics?.estimatedBpm || 118)));
    const totalSpan = Math.max(
      1,
      audioBuffer?.duration ||
        Math.max(...line.notes.map((n) => n.startSec + n.durationSec), 2)
    );

    const nextSteps: SequencerStep[] = Array.from({ length: 16 }, () => ({
      active: false,
      noteMidi: 36,
      velocity: 0.8,
      accent: false,
      gate: 0.65,
    }));

    for (const note of line.notes) {
      const idx = Math.max(0, Math.min(15, Math.floor((note.startSec / totalSpan) * 16)));
      nextSteps[idx] = {
        active: true,
        noteMidi: Math.max(24, Math.min(72, note.midi)),
        velocity: Math.max(0.3, Math.min(1, note.velocity)),
        accent: note.velocity > 0.85,
        gate: Math.max(0.25, Math.min(0.95, note.durationSec / (totalSpan / 16))),
      };
    }

    onLoadLineToSequencer(nextSteps, targetBpm, line.name);
  };

  // Export an individual separated melodic line as a standalone .mid file
  const handleExportLineMidi = (line: SeparatedMelodicLine) => {
    const targetBpm = Math.round(analysis?.estimatedBpm || metrics?.estimatedBpm || 118);
    const events: RecordedMidiEvent[] = line.notes.map((n) => ({
      midi: n.midi,
      velocity: n.velocity,
      startSec: n.startSec,
      durationSec: Math.max(0.08, n.durationSec),
    }));
    const blob = encodeMidiFile({
      steps: [],
      bpm: targetBpm,
      swing: 0,
      bars: 1,
      trackName: line.name,
      recordedEvents: events,
    });
    const slug = line.name.toLowerCase().replace(/[^a-z0-9]+/gi, '-');
    triggerBlobDownload(blob, `linia-${slug}.mid`);
  };

  const totalDuration = audioBuffer?.duration || 1;

  return (
    <div className="bg-[#11141c] border border-[#1f2532] rounded-lg p-4 sm:p-5 flex flex-col gap-5">
      {/* Header & Source Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100 font-[var(--font-display)]">
            Moduł Nagrania, Analizy AI i Separacji Linii Melodycznych
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5">
            <span>Nagraj syntezator lub mikrofon, odtwórz z pełną animacją 3D i rozdziel utwór na pojedyncze linie</span>
          </div>
        </div>

        {/* Recording Source Selector + Upload */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-[#0b0d12] p-1 rounded-md border border-[#1e2430]">
            <button
              type="button"
              disabled={isRecording}
              onClick={() => setRecordSource('synth')}
              className={`hw-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                recordSource === 'synth'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <AudioLines className="w-3.5 h-3.5" />
              Syntezator
            </button>
            <button
              type="button"
              disabled={isRecording}
              onClick={() => setRecordSource('mic')}
              className={`hw-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                recordSource === 'mic'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              Mikrofon
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.webm"
            onChange={handleUploadAudioFile}
            className="hidden"
          />
          <button
            type="button"
            disabled={isRecording}
            onClick={() => fileInputRef.current?.click()}
            className="hw-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#161b26] hover:bg-[#1f2636] text-slate-200 border border-[#263044] whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Wczytaj Audio
          </button>
        </div>
      </div>

      {/* AI Music Generator Panel — generates a real stereo WAV track and loads it like an uploaded file */}
      <div className="bg-[#0b0e14] border border-amber-500/30 rounded-md p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300">
              <Music2 className="w-3.5 h-3.5" />
            </span>
            <div>
              <h3 className="text-xs font-semibold text-amber-200 font-[var(--font-display)]">
                Generator Muzyki AI — wygeneruj i wgraj utwór jak plik audio
              </h3>
              <p className="text-[11px] text-slate-400">
                Opisz styl lub kliknij preset — model wygeneruje pełny utwór stereo WAV i załaduje go prosto na oś czasu i membranę 3D
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {AI_MUSIC_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={isGeneratingMusic}
                onClick={() => {
                  setGenPrompt(preset.prompt);
                  setGenBpm(preset.bpm);
                  setGenKey(preset.key);
                  setGenDuration(preset.durationSec);
                }}
                className="hw-btn px-2 py-1 rounded text-[11px] font-medium bg-[#141925] hover:bg-amber-500/15 text-slate-300 hover:text-amber-200 border border-[#242e42] hover:border-amber-500/40 whitespace-nowrap"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
          <div className="lg:col-span-6">
            <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">
              Opis utworu / nastrój / instrumenty
            </label>
            <input
              type="text"
              value={genPrompt}
              onChange={(e) => setGenPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleGenerateMusicTrack();
                }
              }}
              placeholder="Np. Głęboki sub-bas dub techno 118 BPM z przestrzenną melodią ambient..."
              className="w-full bg-[#111520] border border-[#263044] focus:border-amber-400/70 rounded-md px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none"
            />
          </div>

          <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">Tempo (BPM)</label>
              <input
                type="number"
                min={55}
                max={180}
                value={genBpm}
                onChange={(e) => setGenBpm(Math.max(55, Math.min(180, Number(e.target.value) || 116)))}
                className="w-full bg-[#111520] border border-[#263044] rounded-md px-2.5 py-2 text-xs font-mono text-slate-100 outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">Tonacja</label>
              <select
                value={genKey}
                onChange={(e) => setGenKey(e.target.value)}
                className="w-full bg-[#111520] border border-[#263044] rounded-md px-2 py-2 text-xs text-slate-100 outline-none"
              >
                {['A moll', 'C moll', 'D moll', 'E moll', 'F moll', 'G moll', 'C dur', 'G dur'].map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">Czas</label>
              <select
                value={genDuration}
                onChange={(e) => setGenDuration(Number(e.target.value))}
                className="w-full bg-[#111520] border border-[#263044] rounded-md px-2 py-2 text-xs font-mono text-slate-100 outline-none"
              >
                {[8, 12, 16, 24].map((sec) => (
                  <option key={sec} value={sec}>
                    {sec} s
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">Silnik AI</label>
              <select
                value={genEngineMode}
                onChange={(e) => setGenEngineMode(e.target.value as 'auto' | 'composer' | 'lyria')}
                className="w-full bg-[#111520] border border-[#263044] rounded-md px-2 py-2 text-xs text-slate-100 outline-none"
              >
                <option value="auto">Auto (Lyria 3 / Studio)</option>
                <option value="composer">Gemini 3.5 + DSP</option>
                <option value="lyria">Google Lyria 3</option>
              </select>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSeparateGenerated}
              onChange={(e) => setAutoSeparateGenerated(e.target.checked)}
              className="accent-amber-400 rounded"
            />
            Od razu rozdziel wygenerowany utwór na 4 ścieżki melodyczne (Sub-Bas, Harmonia, Lead, Rytm)
          </label>

          <button
            type="button"
            disabled={isGeneratingMusic || isRecording || !genPrompt.trim()}
            onClick={handleGenerateMusicTrack}
            className="hw-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-bold bg-gradient-to-b from-[#f6dc88] via-[#e4be55] to-[#c79a2e] hover:brightness-110 disabled:opacity-45 text-[#14120d] border border-[#fae6a4] shadow-[0_4px_18px_rgba(228,190,85,0.32)] whitespace-nowrap"
          >
            <Wand2 className="w-3.5 h-3.5" />
            {isGeneratingMusic ? 'Generuję i wgrywam utwór AI...' : 'Generuj Utwór AI i Wgraj'}
          </button>
        </div>

        {genStatusNote && (
          <div className="text-[11px] text-emerald-300/95 bg-emerald-500/10 border border-emerald-500/25 rounded px-2.5 py-1.5">
            {genStatusNote}
          </div>
        )}
      </div>

            {/* Transport Bar for Recording, Animated Playback & AI Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0b0e14] border border-[#1d2331] rounded-md p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleRecord}
            className={`hw-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold border whitespace-nowrap ${
              isRecording
                ? 'bg-rose-500 text-white border-rose-400'
                : 'bg-[#1a151b] hover:bg-rose-500/20 text-rose-300 border-rose-500/45'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                Zatrzymaj Nagranie ({recordElapsed.toFixed(1)}s)
              </>
            ) : (
              <>
                <Circle className="w-3.5 h-3.5 fill-rose-400 text-rose-400" />
                Nagraj ({recordSource === 'synth' ? 'Syntezator' : 'Mikrofon'})
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!audioBuffer || isRecording}
            onClick={handleTogglePlayRec}
            className={`hw-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold border whitespace-nowrap disabled:opacity-40 ${
              isPlayingRec && activeBandLineId === null
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-[#18202f] hover:bg-[#222d42] text-slate-100 border-[#2b374d]'
            }`}
          >
            {isPlayingRec && activeBandLineId === null ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current" />
                Pauza
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                Odtwórz z Animacją
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!audioBuffer}
            onClick={() => setLoopRec((v) => !v)}
            className={`hw-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border whitespace-nowrap disabled:opacity-40 ${
              loopRec
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                : 'bg-[#141823] text-slate-400 border-[#242c3d]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            Pętla
          </button>

          {wavBlob && (
            <button
              type="button"
              onClick={() => triggerBlobDownload(wavBlob, 'rezonans-nagranie.wav')}
              className="hw-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-[#141823] hover:bg-[#1d2333] text-slate-300 border border-[#242c3d] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              WAV
            </button>
          )}
        </div>

        {/* AI Analysis & Melodic Separation Primary Trigger */}
        <button
          type="button"
          disabled={!audioBuffer || isRecording || isAnalyzing}
          onClick={handleAnalyzeWithAi}
          className="hw-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {isAnalyzing ? 'Analiza AI i separacja...' : 'Analizuj AI i Rozdziel Linie'}
        </button>
      </div>

      {/* Animated Waveform & Spectral Timeline Player */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
          <span className="truncate text-slate-300 font-sans font-medium">
            {recordingName}
            {activeBandLineId && analysis && (
              <span className="text-cyan-300 ml-2">
                · Izolacja pasma: {analysis.melodicLines.find((l) => l.id === activeBandLineId)?.name}
              </span>
            )}
          </span>
          <span>
            {playheadSec.toFixed(2)} s / {(audioBuffer?.duration ?? 0).toFixed(2)} s
          </span>
        </div>

        <div className="relative h-[126px] w-full rounded-md border border-[#1f2636] overflow-hidden bg-[#090b10]">
          <canvas
            ref={waveCanvasRef}
            onClick={handleScrubCanvas}
            className={`w-full h-full block ${audioBuffer ? 'cursor-pointer' : 'cursor-default'}`}
          />
        </div>
      </div>

      {/* Measured Acoustic Parameters Description (Opis Parametrów Nagrania) */}
      {metrics && (
        <div className="bg-[#0b0e14] border border-[#1d2331] rounded-md p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-200 font-[var(--font-display)]">
              Opis Parametrów Akustycznych Nagrania
            </h3>
            <span className="text-[11px] font-mono tabular-nums text-slate-400">
              {metrics.sampleRate} Hz · {metrics.channels === 2 ? 'Stereo' : 'Mono'} · {metrics.transientCount} transjentów
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-[#11151f] border border-[#1e2534] rounded p-2.5">
              <div className="text-[10px] text-slate-400">Ton podstawowy</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-amber-300 mt-0.5">
                {metrics.dominantPitchHz} Hz
              </div>
              <div className="text-[10px] font-mono text-slate-400">{metrics.dominantNoteLabel}</div>
            </div>

            <div className="bg-[#11151f] border border-[#1e2534] rounded p-2.5">
              <div className="text-[10px] text-slate-400">Szczyt / RMS</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-slate-100 mt-0.5">
                {metrics.peakDb} dB
              </div>
              <div className="text-[10px] font-mono text-slate-400">RMS {metrics.rmsDb} dBFS</div>
            </div>

            <div className="bg-[#11151f] border border-[#1e2534] rounded p-2.5">
              <div className="text-[10px] text-slate-400">Zakres dynamiki</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-cyan-300 mt-0.5">
                {metrics.dynamicRangeDb} dB
              </div>
              <div className="text-[10px] text-slate-400">
                {metrics.dynamicRangeDb > 12 ? 'Wysoka ekspresja' : 'Gęsta kompresja'}
              </div>
            </div>

            <div className="bg-[#11151f] border border-[#1e2534] rounded p-2.5">
              <div className="text-[10px] text-slate-400">Jasność (Centroid)</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-slate-100 mt-0.5">
                {metrics.spectralCentroidHz} Hz
              </div>
              <div className="text-[10px] text-slate-400">
                {metrics.spectralCentroidHz < 380 ? 'Ciemny sub-bas' : metrics.spectralCentroidHz < 1200 ? 'Ciepły środek' : 'Jasna barwa'}
              </div>
            </div>

            <div className="bg-[#11151f] border border-[#1e2534] rounded p-2.5">
              <div className="text-[10px] text-slate-400">Szacowane tempo</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-slate-100 mt-0.5">
                {analysis?.estimatedBpm ? Math.round(analysis.estimatedBpm) : metrics.estimatedBpm} BPM
              </div>
              <div className="text-[10px] text-slate-400">
                {analysis?.detectedKey || 'Analiza rytmu'}
              </div>
            </div>

            <div className="bg-[#11151f] border border-[#1e2534] rounded p-2.5">
              <div className="text-[10px] text-slate-400">Czas trwania</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-slate-100 mt-0.5">
                {metrics.durationSec.toFixed(2)} s
              </div>
              <div className="text-[10px] text-slate-400">Zsynchron. z 3D</div>
            </div>
          </div>

          {/* 4-Band Spectral Energy Breakdown */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            {[
              { label: 'Sub-Bas (20–80 Hz)', pct: metrics.bandEnergy.subBassPct, color: 'bg-amber-500' },
              { label: 'Bas / Korpus (80–250 Hz)', pct: metrics.bandEnergy.bassBodyPct, color: 'bg-amber-300' },
              { label: 'Środek (250 Hz–2 kHz)', pct: metrics.bandEnergy.midRangePct, color: 'bg-cyan-400' },
              { label: 'Góra (2–12 kHz)', pct: metrics.bandEnergy.highAirPct, color: 'bg-emerald-400' },
            ].map((b) => (
              <div key={b.label} className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono tabular-nums">
                  <span className="text-slate-400 truncate">{b.label}</span>
                  <span className="text-slate-200">{b.pct}%</span>
                </div>
                <div className="h-1.5 bg-[#171c28] rounded-xs overflow-hidden">
                  <div className={`h-full ${b.color}`} style={{ width: `${b.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Error message if AI API returns an error */}
      {analysisError && (
        <div className="bg-rose-500/10 border border-rose-500/35 rounded-md px-4 py-3 text-xs text-rose-200">
          {analysisError}
        </div>
      )}

      {/* Loading skeleton while Gemini AI analyzes the recording */}
      {isAnalyzing && (
        <div className="bg-[#0b0e14] border border-amber-500/30 rounded-md p-4 flex items-center gap-3 text-xs text-amber-200">
          <Sparkles className="w-4 h-4 text-amber-400 shrink-0 animate-spin" />
          <span>
            Moduł AI analizuje strukturę harmoniczną, dynamikę oraz rozdziela nagranie na niezależne linie melodyczne...
          </span>
        </div>
      )}

      {/* AI Musical Analysis Report & Separated Melodic Lines Studio */}
      {analysis && (
        <div className="space-y-4 pt-2 border-t border-[#1e2432]">
          {/* AI Summary & Insights */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-[#0b0e14] border border-[#1f2636] rounded-md p-4 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
                  {analysis.title}
                </h3>
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-amber-300">
                  <span>{analysis.detectedKey}</span>
                  <span aria-hidden="true">·</span>
                  <span>{Math.round(analysis.estimatedBpm)} BPM</span>
                </div>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{analysis.summary}</p>
              <p className="text-xs text-slate-400 leading-relaxed pt-1 border-t border-[#19202e]">
                <strong className="text-slate-200">Charakterystyka parametrów:</strong> {analysis.acousticInsights}
              </p>
              <div className="text-[11px] text-cyan-300 font-medium pt-0.5">
                Styl i klimat: {analysis.genreMood}
              </div>
            </div>

            <div className="lg:col-span-5 bg-[#0b0e14] border border-[#1f2636] rounded-md p-4 space-y-2">
              <h4 className="text-xs font-semibold text-slate-200 font-[var(--font-display)]">
                Wskazówki Produkcyjne AI
              </h4>
              <ul className="space-y-2 text-xs text-slate-300">
                {analysis.productionTips.map((tip, idx) => (
                  <li key={idx} className="flex items-start gap-2 leading-relaxed">
                    <span className="font-mono text-amber-400 shrink-0">0{idx + 1}.</span>
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Separated Melodic Lines Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-100 font-[var(--font-display)]">
                Rozdzielone Linie Melodyczne ({analysis.melodicLines.length} ścieżki)
              </h3>
            </div>

            <div className="flex items-center gap-2">
              {playingLineMode !== 'none' ? (
                <button
                  type="button"
                  onClick={stopMelodicLinePlayback}
                  className="hw-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-amber-500 text-slate-950"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Zatrzymaj Linie
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => playSeparatedLinesSynth(analysis.melodicLines, 'mix')}
                  className="hw-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#18202f] hover:bg-[#232f45] text-amber-300 border border-amber-500/35"
                >
                  <Play className="w-3 h-3 fill-current" />
                  Odtwórz Miks Rozdzielonych Linii
                </button>
              )}
            </div>
          </div>

          {/* Individual Separated Melodic Track Lanes */}
          <div className="space-y-3">
            {analysis.melodicLines.map((line) => {
              const roleStyle = ROLE_META[line.role] || ROLE_META.lead;
              const isMuted = mutedLines.has(line.id);
              const isSolo = soloLineId === line.id;
              const isThisSynthPlaying =
                (playingLineMode === 'single' && playingLineId === line.id) ||
                (playingLineMode === 'mix' && (soloLineId ? isSolo : !isMuted));
              const isThisBandPlaying = isPlayingRec && activeBandLineId === line.id;

              const minMidi = Math.min(...line.notes.map((n) => n.midi), 36);
              const maxMidi = Math.max(...line.notes.map((n) => n.midi), minMidi + 12);
              const midiSpan = Math.max(6, maxMidi - minMidi);

              return (
                <div
                  key={line.id}
                  className={`rounded-md border p-3.5 space-y-3 transition-colors ${
                    isThisSynthPlaying || isThisBandPlaying
                      ? 'bg-[#121723] border-amber-500/45'
                      : 'bg-[#0b0e14] border-[#1f2636]'
                  } ${isMuted && !isSolo ? 'opacity-60' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-xs sm:text-sm font-semibold text-slate-100">{line.name}</h4>
                        <span className={`text-[11px] font-mono ${roleStyle.accent}`}>
                          {roleStyle.label}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          · {Math.round(line.freqMinHz)}–{Math.round(line.freqMaxHz)} Hz · {line.notes.length} nut
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{line.description}</p>
                    </div>

                    {/* Track Actions */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setMutedLines((prev) => {
                            const next = new Set(prev);
                            if (next.has(line.id)) next.delete(line.id);
                            else next.add(line.id);
                            return next;
                          })
                        }
                        title="Wycisz linię w miksie"
                        className={`hw-btn px-2 py-1 text-[11px] font-mono rounded border ${
                          isMuted
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/45'
                            : 'bg-[#141925] text-slate-400 border-[#252d3f] hover:text-slate-200'
                        }`}
                      >
                        {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => setSoloLineId((prev) => (prev === line.id ? null : line.id))}
                        className={`hw-btn px-2 py-1 text-[11px] font-mono rounded border ${
                          isSolo
                            ? 'bg-amber-500/25 text-amber-300 border-amber-500/50'
                            : 'bg-[#141925] text-slate-400 border-[#252d3f] hover:text-slate-200'
                        }`}
                      >
                        Solo
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (playingLineMode === 'single' && playingLineId === line.id) {
                            stopMelodicLinePlayback();
                          } else {
                            playSeparatedLinesSynth(analysis.melodicLines, 'single', line.id);
                          }
                        }}
                        className={`hw-btn inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap ${
                          playingLineMode === 'single' && playingLineId === line.id
                            ? 'bg-amber-500 text-slate-950 border-amber-400'
                            : 'bg-[#151c29] hover:bg-[#1e273a] text-slate-200 border-[#283247]'
                        }`}
                      >
                        <Play className="w-3 h-3 fill-current" />
                        Odsłuch Syntezy
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (isThisBandPlaying) {
                            stopRecordingPlayback();
                          } else {
                            startPlayback(
                              0,
                              { minHz: line.freqMinHz, maxHz: line.freqMaxHz },
                              line.id
                            );
                          }
                        }}
                        className={`hw-btn inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap ${
                          isThisBandPlaying
                            ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                            : 'bg-[#151c29] hover:bg-[#1e273a] text-cyan-300 border-[#283247]'
                        }`}
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        Izoluj Pasmo
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSendLineToSequencer(line)}
                        className="hw-btn px-2.5 py-1 text-[11px] font-medium rounded bg-[#151c29] hover:bg-[#1e273a] text-amber-300 border border-[#283247] whitespace-nowrap"
                      >
                        Do Sekwencera
                      </button>

                      <button
                        type="button"
                        onClick={() => handleExportLineMidi(line)}
                        className="hw-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded bg-[#151c29] hover:bg-[#1e273a] text-slate-300 border border-[#283247] whitespace-nowrap"
                      >
                        <FileMusic className="w-3 h-3" />
                        MIDI
                      </button>
                    </div>
                  </div>

                  {/* Interactive Mini Piano-Roll Visualization of Separated Notes */}
                  <div className="relative h-14 w-full rounded bg-[#080a0f] border border-[#1a202d] overflow-hidden">
                    {line.notes.map((n, nIdx) => {
                      const leftPct = Math.max(0, Math.min(96, (n.startSec / totalDuration) * 100));
                      const widthPct = Math.max(2.5, Math.min(100 - leftPct, (n.durationSec / totalDuration) * 100));
                      const normPitch = (n.midi - minMidi) / midiSpan;
                      const topPct = 76 - normPitch * 64;
                      const activeNow =
                        isThisSynthPlaying &&
                        linePlayheadSec >= n.startSec &&
                        linePlayheadSec <= n.startSec + n.durationSec;

                      return (
                        <div
                          key={nIdx}
                          title={`${n.noteName} · ${n.startSec.toFixed(2)}s (${n.durationSec.toFixed(2)}s)`}
                          className={`absolute h-3 rounded-xs px-1 flex items-center text-[8px] font-mono leading-none overflow-hidden transition-transform duration-75 ${
                            activeNow
                              ? 'bg-white text-slate-950 scale-y-125 z-10'
                              : `${roleStyle.barBg} text-slate-950/90 opacity-85`
                          }`}
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            top: `${topPct}%`,
                          }}
                        >
                          <span className="truncate font-semibold">{n.noteName}</span>
                        </div>
                      );
                    })}

                    {/* Live Piano-Roll Playhead */}
                    {(isThisSynthPlaying || isThisBandPlaying) && (
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white/90"
                        style={{
                          left: `${Math.min(
                            100,
                            (((isThisBandPlaying ? playheadSec : linePlayheadSec) / totalDuration) * 100)
                          )}%`,
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
