import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Circle, Disc, Play, Square, VolumeX } from 'lucide-react';
import { AudioEngine } from './audio/AudioEngine';
import {
  DEFAULT_HAPTIC_CONFIG,
  HapticConfig,
  HapticEngine,
  HapticTelemetry,
} from './audio/HapticEngine';
import { triggerBlobDownload } from './audio/exporters';
import { AudioRecorderAnalyzer } from './components/AudioRecorderAnalyzer';
import { EnvelopeEditor } from './components/EnvelopeEditor';
import { ExportModal } from './components/ExportModal';
import { HapticResonancePanel } from './components/HapticResonancePanel';
import { MembraneDrumPads, MembranePadConfig } from './components/MembraneDrumPads';
import { SpatialPad3D } from './components/SpatialPad3D';
import { StepSequencerAndKeyboard } from './components/StepSequencerAndKeyboard';
import { SynthControlDeck } from './components/SynthControlDeck';
import { TriangularMembrane3D } from './components/TriangularMembrane3D';
import { VstPluginRack } from './components/VstPluginRack';
import { WaveformVisualizer } from './components/WaveformVisualizer';
import { DjControllerTab } from './components/dj/DjControllerTab';
import {
  BASS_PRESETS,
  DEFAULT_AMP_ENV,
  DEFAULT_FILTER_ENV,
  DEFAULT_SPATIAL_PARAMS,
  DEFAULT_SYNTH_PARAMS,
  DEFAULT_VST_RACK,
  PATTERN_PRESETS,
  freqToMidi,
  midiToFreq,
} from './data/bassPresets';
import {
  BassPreset,
  EnvelopeParams,
  RecordedMidiEvent,
  SequencerStep,
  SpatialParams,
  SynthParams,
  VstPlugin,
} from './types/synth';

type WorkspaceTab = 'studio' | 'ai' | 'vst' | 'haptic' | 'library' | 'dj';

const USER_PRESETS_KEY = 'rezonans-user-bass-presets-v1';

function loadUserPresets(): BassPreset[] {
  try {
    const raw = localStorage.getItem(USER_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [exportOpen, setExportOpen] = useState(false);

  // Presets (built-in + custom saved)
  const [userPresets, setUserPresets] = useState<BassPreset[]>(() => loadUserPresets());
  const allPresets = useMemo(() => [...BASS_PRESETS, ...userPresets], [userPresets]);
  const [activePresetId, setActivePresetId] = useState<string>(BASS_PRESETS[0].id);

  // Core Synth, Envelope, Spatial, VST & Haptic state
  const [synth, setSynth] = useState<SynthParams>(() => ({
    ...DEFAULT_SYNTH_PARAMS,
    ...BASS_PRESETS[0].synth,
  }));
  const [ampEnv, setAmpEnv] = useState<EnvelopeParams>(BASS_PRESETS[0].ampEnv || DEFAULT_AMP_ENV);
  const [filterEnv, setFilterEnv] = useState<EnvelopeParams>(
    BASS_PRESETS[0].filterEnv || DEFAULT_FILTER_ENV
  );
  const [spatial, setSpatial] = useState<SpatialParams>(DEFAULT_SPATIAL_PARAMS);
  const [liveOrbitPos, setLiveOrbitPos] = useState<{ x: number; y: number; z: number } | null>(null);
  const [vstRack, setVstRack] = useState<VstPlugin[]>(DEFAULT_VST_RACK);
  const [hapticConfig, setHapticConfig] = useState<HapticConfig>(DEFAULT_HAPTIC_CONFIG);
  const [hapticTelemetry, setHapticTelemetry] = useState<HapticTelemetry | null>(null);

  // Sequencer & Transport state
  const [steps, setSteps] = useState<SequencerStep[]>(() =>
    PATTERN_PRESETS[0].steps.map((s) => ({ ...s }))
  );
  const [bpm, setBpm] = useState<number>(PATTERN_PRESETS[0].bpm);
  const [swing, setSwing] = useState<number>(PATTERN_PRESETS[0].swing);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentStep, setCurrentStep] = useState<number>(0);
  const [activeNotes, setActiveNotes] = useState<Set<number>>(() => new Set());

  // Live Recording state
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [lastLiveWav, setLastLiveWav] = useState<Blob | null>(null);
  const [recordedMidi, setRecordedMidi] = useState<RecordedMidiEvent[]>([]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const recStartMsRef = useRef<number>(0);
  const activeMidiStartRef = useRef<Map<number, number>>(new Map());

  // Persistent AudioEngine & HapticEngine instances
  const audioEngine = useMemo(
    () =>
      new AudioEngine(
        { ...DEFAULT_SYNTH_PARAMS, ...BASS_PRESETS[0].synth },
        BASS_PRESETS[0].ampEnv,
        BASS_PRESETS[0].filterEnv,
        DEFAULT_SPATIAL_PARAMS,
        DEFAULT_VST_RACK
      ),
    []
  );
  const hapticEngine = useMemo(() => new HapticEngine(DEFAULT_HAPTIC_CONFIG), []);

  // Refs for accurate timer loops without tearing down intervals unnecessarily
  const synthRef = useRef(synth);
  const stepsRef = useRef(steps);
  const bpmRef = useRef(bpm);
  const swingRef = useRef(swing);
  synthRef.current = synth;
  stepsRef.current = steps;
  bpmRef.current = bpm;
  swingRef.current = swing;

  // Cleanup audio & haptic motors on unmount
  useEffect(() => {
    return () => {
      hapticEngine.stopMotor();
      audioEngine.dispose();
    };
  }, [audioEngine, hapticEngine]);

  // Sync parameter changes to engines
  useEffect(() => {
    audioEngine.updateSynth(synth);
  }, [audioEngine, synth]);

  useEffect(() => {
    audioEngine.updateEnvelopes(ampEnv, filterEnv);
  }, [audioEngine, ampEnv, filterEnv]);

  useEffect(() => {
    audioEngine.applySpatial(spatial);
  }, [audioEngine, spatial]);

  useEffect(() => {
    audioEngine.updateVstRack(vstRack);
  }, [audioEngine, vstRack]);

  useEffect(() => {
    hapticEngine.updateConfig(hapticConfig);
  }, [hapticEngine, hapticConfig]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const handleSynthChange = useCallback((patch: Partial<SynthParams>) => {
    setSynth((prev) => {
      const next = { ...prev, ...patch };
      if (patch.chassisResonanceFreq !== undefined) {
        setHapticConfig((hc) => ({ ...hc, chassisFreqHz: patch.chassisResonanceFreq! }));
      }
      return next;
    });
  }, []);

  const handleHapticChange = useCallback((patch: Partial<HapticConfig>) => {
    setHapticConfig((prev) => {
      const next = { ...prev, ...patch };
      if (patch.chassisFreqHz !== undefined) {
        setSynth((s) => ({ ...s, chassisResonanceFreq: patch.chassisFreqHz! }));
      }
      return next;
    });
  }, []);

  const handleSelectPreset = useCallback(
    (preset: BassPreset) => {
      setActivePresetId(preset.id);
      setSynth((prev) => ({ ...prev, ...preset.synth }));
      setAmpEnv({ ...preset.ampEnv });
      setFilterEnv({ ...preset.filterEnv });
      if (preset.synth.chassisResonanceFreq) {
        setHapticConfig((hc) => ({ ...hc, chassisFreqHz: preset.synth.chassisResonanceFreq! }));
      }
      // Audition the preset immediately with a crisp low-frequency note
      const previewFreq = preset.synth.baseFrequency ?? synthRef.current.baseFrequency;
      audioEngine.triggerOneShot(previewFreq, 0.34, 0.92);
    },
    [audioEngine]
  );

  const handleSaveUserPreset = useCallback(() => {
    const idx = userPresets.length + 1;
    const custom: BassPreset = {
      id: `user-bass-${Date.now()}`,
      name: `Własny Bas #${idx}`,
      category: 'Sub-Bas',
      description: `Zapisany preset użytkownika (${synth.baseFrequency.toFixed(1)} Hz, ${synth.osc1Wave}).`,
      synth: { ...synth },
      ampEnv: { ...ampEnv },
      filterEnv: { ...filterEnv },
    };
    const next = [...userPresets, custom];
    setUserPresets(next);
    setActivePresetId(custom.id);
    try {
      localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    showToast(`Zapisano preset "${custom.name}" w bibliotece.`);
  }, [ampEnv, filterEnv, showToast, synth, userPresets]);

  // Playback controller (handles loop, drone, pulse, oneshot)
  useEffect(() => {
    if (!isPlaying) {
      audioEngine.setDroneActive(false);
      return;
    }

    if (synth.playbackMode === 'drone') {
      audioEngine.setDroneActive(true);
      return () => {
        audioEngine.setDroneActive(false);
      };
    }

    audioEngine.setDroneActive(false);

    if (synth.playbackMode === 'oneshot') {
      audioEngine.triggerOneShot(synthRef.current.baseFrequency, 0.45, 0.95);
      setIsPlaying(false);
      return;
    }

    if (synth.playbackMode === 'pulse') {
      let timerId = 0;
      const runPulse = () => {
        const rate = Math.max(0.5, synthRef.current.pulseRateHz);
        const intervalMs = 1000 / rate;
        audioEngine.triggerOneShot(
          synthRef.current.baseFrequency,
          Math.min(0.4, (intervalMs / 1000) * 0.52),
          0.9
        );
        timerId = window.setTimeout(runPulse, intervalMs);
      };
      runPulse();
      return () => window.clearTimeout(timerId);
    }

    // Default: 16-Step Loop Sequencer mode
    let stepIdx = 0;
    let timerId = 0;
    let cancelled = false;

    const scheduleNext = () => {
      if (cancelled) return;
      const currentSteps = stepsRef.current;
      const step = currentSteps[stepIdx];
      setCurrentStep(stepIdx);

      const stepSec = 60 / bpmRef.current / 4;
      if (step && step.active) {
        const freq = midiToFreq(step.noteMidi);
        const vel = step.accent ? Math.min(1, step.velocity * 1.15) : step.velocity;
        audioEngine.triggerOneShot(freq, stepSec * step.gate * 1.25, vel);
      }

      const isOdd = stepIdx % 2 === 1;
      const swingFactor = isOdd ? 1 - swingRef.current * 0.45 : 1 + swingRef.current * 0.45;
      const delayMs = Math.max(45, stepSec * 1000 * swingFactor);

      stepIdx = (stepIdx + 1) % 16;
      timerId = window.setTimeout(scheduleNext, delayMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [audioEngine, isPlaying, synth.playbackMode]);

  const handleTogglePlay = async () => {
    await audioEngine.ensureContext();
    setIsPlaying((p) => !p);
  };

  const handlePanicStop = () => {
    setIsPlaying(false);
    audioEngine.stopAll();
    hapticEngine.stopMotor();
    setActiveNotes(new Set());
  };

  const handleTriggerOneShot = async () => {
    await audioEngine.ensureContext();
    audioEngine.triggerOneShot(synth.baseFrequency, 0.36, 0.95);
  };

  const handleNoteDown = useCallback(
    async (midi: number) => {
      const freq = midiToFreq(midi);
      setActiveNotes((prev) => {
        const next = new Set(prev);
        next.add(midi);
        return next;
      });
      await audioEngine.noteOn(`key-${midi}`, freq, 0.92);
      if (isRecording) {
        activeMidiStartRef.current.set(midi, (performance.now() - recStartMsRef.current) / 1000);
      }
    },
    [audioEngine, isRecording]
  );

  const handleNoteUp = useCallback(
    (midi: number) => {
      setActiveNotes((prev) => {
        if (!prev.has(midi)) return prev;
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
      audioEngine.noteOff(`key-${midi}`);
      if (isRecording && activeMidiStartRef.current.has(midi)) {
        const startSec = activeMidiStartRef.current.get(midi)!;
        activeMidiStartRef.current.delete(midi);
        const endSec = (performance.now() - recStartMsRef.current) / 1000;
        setRecordedMidi((prev) => [
          ...prev,
          { midi, velocity: 0.9, startSec, durationSec: Math.max(0.08, endSec - startSec) },
        ]);
      }
    },
    [audioEngine, isRecording]
  );

  const handleToggleRecord = async () => {
    if (!isRecording) {
      await audioEngine.startLiveRecording();
      recStartMsRef.current = performance.now();
      activeMidiStartRef.current.clear();
      setRecordedMidi([]);
      setIsRecording(true);
      showToast('Rozpoczęto nagrywanie sesji audio (WAV) i MIDI...');
    } else {
      const blob = audioEngine.stopLiveRecording(16);
      setIsRecording(false);
      if (blob) {
        setLastLiveWav(blob);
        triggerBlobDownload(blob, `rezonans-sesja-${bpm}bpm.wav`);
        showToast('Nagranie zakończone — pobrano plik WAV.');
      }
    }
  };

  const handleSelectPattern = (patternId: string) => {
    const found = PATTERN_PRESETS.find((p) => p.id === patternId);
    if (!found) return;
    setSteps(found.steps.map((s) => ({ ...s })));
    setBpm(found.bpm);
    setSwing(found.swing);
  };

  const handleTestHapticPulse = async () => {
    await audioEngine.ensureContext();
    audioEngine.triggerMembraneStrike({
      freq: hapticConfig.chassisFreqHz,
      velocity: 1.0,
      decaySec: 0.55,
      punch: 0.85,
      edgeRatio: 0.1,
    });
    hapticEngine.testPulse(hapticConfig.chassisFreqHz);
  };

  const handleMembranePadStrike = useCallback(
    async (ev: {
      pad: MembranePadConfig;
      velocity: number;
      decaySec: number;
      punch: number;
      edgeRatio: number;
    }) => {
      await audioEngine.triggerMembraneStrike({
        freq: ev.pad.freqHz,
        velocity: ev.velocity,
        decaySec: ev.decaySec,
        punch: ev.punch,
        edgeRatio: ev.edgeRatio,
      });
      if (hapticConfig.enabled && hapticConfig.mode !== 'off') {
        hapticEngine.testPulse(ev.pad.freqHz);
      }
      if (isRecording) {
        const startSec = (performance.now() - recStartMsRef.current) / 1000;
        setRecordedMidi((prev) => [
          ...prev,
          {
            midi: freqToMidi(ev.pad.freqHz),
            velocity: ev.velocity,
            startSec,
            durationSec: Math.min(1.2, Math.max(0.18, ev.decaySec * 0.6)),
          },
        ]);
      }
    },
    [audioEngine, hapticConfig.enabled, hapticConfig.mode, hapticEngine, isRecording]
  );

  const handleLoadAiLineToSequencer = useCallback(
    (nextSteps: SequencerStep[], nextBpm: number, lineName: string) => {
      setSteps(nextSteps);
      setBpm(nextBpm);
      setSynth((prev) => ({ ...prev, playbackMode: 'loop' }));
      showToast(`Załadowano linię "${lineName}" do 16-krokowego sekwencera (${nextBpm} BPM).`);
    },
    [showToast]
  );

  const activePreset = allPresets.find((p) => p.id === activePresetId) || allPresets[0];

  // Subtle physical chassis micro-resonance on the console shell (compositor transform only)
  const shakeAmount =
    hapticConfig.visualChassisShake && hapticTelemetry && hapticTelemetry.motorForce > 0.14
      ? Math.min(2.2, hapticTelemetry.motorForce * 2.4)
      : 0;

  return (
    <div className="min-h-screen bg-[#0b0d11] text-[#e6e9f0] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#0d1016]/95 border-b border-[#1c222f] px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element display brand wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('studio');
          }}
          className="text-base sm:text-lg font-bold tracking-tight text-slate-100 font-[var(--font-display)] whitespace-nowrap shrink-0"
        >
          Rezonans Studio
        </a>

        {/* Zone 2: 6 clean single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
          {(
            [
              ['studio', 'Studio'],
              ['ai', 'Nagrywanie i AI'],
              ['vst', 'Wtyczki VST'],
              ['haptic', 'Haptyka'],
              ['library', 'Biblioteka'],
              ['dj', 'Sampler DJ'],
            ] as [WorkspaceTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === id
                  ? 'text-slate-100 border-amber-500'
                  : 'text-slate-400 border-transparent hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single primary CTA action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="hw-btn px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-md whitespace-nowrap shrink-0"
          >
            Eksport WAV / MIDI
          </button>
        </div>
      </header>

      {/* Mobile navigation strip (compact, non-sticky) */}
      <div className="flex md:hidden items-center gap-1 px-4 py-2 bg-[#0e1118] border-b border-[#1b212e] overflow-x-auto">
        {(
          [
            ['studio', 'Studio'],
            ['ai', 'Nagrywanie i AI'],
            ['vst', 'Wtyczki VST'],
            ['haptic', 'Haptyka'],
            ['library', 'Biblioteka'],
            ['dj', 'Sampler DJ'],
          ] as [WorkspaceTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`hw-btn px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
              activeTab === id
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 border border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Fast Production Workflow Transport Bar */}
      <div className="bg-[#0f131b] border-b border-[#1b212e] px-4 sm:px-6 py-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              className={`hw-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold border whitespace-nowrap shrink-0 ${
                isPlaying
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-[#19202e] hover:bg-[#222b3d] text-slate-100 border-[#2b354a]'
              }`}
            >
              {isPlaying ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              {isPlaying ? 'Zatrzymaj' : synth.playbackMode === 'drone' ? 'Uruchom Dron' : 'Odtwórz Pętlę'}
            </button>

            <button
              type="button"
              onClick={handleToggleRecord}
              className={`hw-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border whitespace-nowrap shrink-0 ${
                isRecording
                  ? 'bg-rose-500/25 text-rose-300 border-rose-500/60'
                  : 'bg-[#151a25] hover:bg-[#1d2433] text-slate-300 border-[#262f42]'
              }`}
            >
              <Circle className={`w-3 h-3 ${isRecording ? 'fill-rose-400 text-rose-400' : 'text-rose-400'}`} />
              {isRecording ? 'Zakończ Nagranie' : 'Nagraj WAV'}
            </button>

            <button
              type="button"
              onClick={handlePanicStop}
              aria-label="Wycisz wszystkie dźwięki"
              className="hw-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-[#151a25] hover:bg-[#1d2433] text-slate-400 hover:text-slate-100 border border-[#262f42] whitespace-nowrap shrink-0"
            >
              <VolumeX className="w-3.5 h-3.5" />
              Wycisz
            </button>
          </div>

          {/* Unboxed studio session metadata */}
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-400">
            <span className="text-slate-200 font-sans font-medium">{activePreset.name}</span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-400">{synth.baseFrequency.toFixed(1)} Hz</span>
            <span aria-hidden="true">·</span>
            <span>{bpm} BPM</span>
            <span aria-hidden="true">·</span>
            <span>
              Rezonans{' '}
              <strong className="text-slate-200">
                {Math.round((hapticTelemetry?.motorForce ?? 0) * 100)}%
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Main Responsive Studio Chassis */}
      <main
        className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-5 will-change-transform"
        style={
          shakeAmount > 0
            ? {
                transform: `translate3d(0, ${(Math.sin(performance.now() * 0.09) * shakeAmount).toFixed(2)}px, 0)`,
              }
            : undefined
        }
      >
        {toastMsg && (
          <div className="flex items-center justify-between gap-3 bg-[#151a26] border border-amber-500/40 rounded-md px-4 py-2.5 text-xs text-amber-200">
            <span className="inline-flex items-center gap-2">
              <Disc className="w-3.5 h-3.5 text-amber-400" />
              {toastMsg}
            </span>
          </div>
        )}

        {/* Primary Focal Stage: 3D Triangular Membrane + Oscilloscope (kept mounted in Studio, AI & Haptic views for continuous 3D feedback) */}
        {(activeTab === 'studio' || activeTab === 'ai' || activeTab === 'haptic') && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-7 min-h-[370px] lg:min-h-[430px]">
              <TriangularMembrane3D
                audioEngine={audioEngine}
                hapticEngine={hapticEngine}
                synth={synth}
                spatial={spatial}
                isPlaying={isPlaying || activeNotes.size > 0}
                onHapticTelemetry={setHapticTelemetry}
                onSpatialOrbitTick={(x, y, z) => setLiveOrbitPos({ x, y, z })}
              />
            </div>

            <div className="lg:col-span-5 flex flex-col">
              <WaveformVisualizer
                audioEngine={audioEngine}
                synth={synth}
                onChangeSynth={handleSynthChange}
                onTriggerOneShot={handleTriggerOneShot}
              />
            </div>
          </section>
        )}

        {/* Oversized Tactile Giant-Membrane Drum Pads directly beneath 3D Membrane */}
        {(activeTab === 'studio' || activeTab === 'haptic') && (
          <section>
            <MembraneDrumPads onStrike={handleMembranePadStrike} />
          </section>
        )}

        {/* Recording, Animated Playback, AI Analysis & Melodic Stem Separation Module */}
        {(activeTab === 'studio' || activeTab === 'ai') && (
          <section>
            <AudioRecorderAnalyzer
              audioEngine={audioEngine}
              onLoadLineToSequencer={handleLoadAiLineToSequencer}
            />
          </section>
        )}

        {/* STUDIO VIEW: Complete Classic Production Console */}
        {activeTab === 'studio' && (
          <>
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              <div className="xl:col-span-5">
                <SynthControlDeck
                  synth={synth}
                  presets={allPresets}
                  activePresetId={activePresetId}
                  onSelectPreset={handleSelectPreset}
                  onChangeSynth={handleSynthChange}
                  onSaveUserPreset={handleSaveUserPreset}
                />
              </div>

              <div className="xl:col-span-4">
                <EnvelopeEditor
                  ampEnv={ampEnv}
                  filterEnv={filterEnv}
                  onChangeAmpEnv={setAmpEnv}
                  onChangeFilterEnv={setFilterEnv}
                />
              </div>

              <div className="xl:col-span-3 flex flex-col gap-4">
                <SpatialPad3D
                  spatial={spatial}
                  liveOrbitPos={liveOrbitPos}
                  onChange={(patch) => setSpatial((prev) => ({ ...prev, ...patch }))}
                />
                <HapticResonancePanel
                  config={hapticConfig}
                  telemetry={hapticTelemetry}
                  onChange={handleHapticChange}
                  onTestPulse={handleTestHapticPulse}
                />
              </div>
            </section>

            {/* Sequencer + 2-Octave Playable Keyboard */}
            <section>
              <StepSequencerAndKeyboard
                steps={steps}
                currentStep={currentStep}
                bpm={bpm}
                swing={swing}
                isLoopPlaying={isPlaying && synth.playbackMode === 'loop'}
                activeNotes={activeNotes}
                onChangeSteps={setSteps}
                onChangeBpm={setBpm}
                onChangeSwing={setSwing}
                onSelectPattern={handleSelectPattern}
                onNoteDown={handleNoteDown}
                onNoteUp={handleNoteUp}
              />
            </section>

            {/* Compact VST Rack below the performance deck */}
            <section>
              <VstPluginRack
                rack={vstRack}
                onChangeRack={setVstRack}
                onLoadImpulseFile={async (file) => {
                  const ab = await file.arrayBuffer();
                  return audioEngine.loadCustomImpulseResponse(ab);
                }}
              />
            </section>
          </>
        )}

        {/* FOCUSED VST RACK VIEW */}
        {activeTab === 'vst' && (
          <section className="space-y-4">
            <VstPluginRack
              rack={vstRack}
              onChangeRack={setVstRack}
              onLoadImpulseFile={async (file) => {
                const ab = await file.arrayBuffer();
                return audioEngine.loadCustomImpulseResponse(ab);
              }}
            />
            <StepSequencerAndKeyboard
              steps={steps}
              currentStep={currentStep}
              bpm={bpm}
              swing={swing}
              isLoopPlaying={isPlaying && synth.playbackMode === 'loop'}
              activeNotes={activeNotes}
              onChangeSteps={setSteps}
              onChangeBpm={setBpm}
              onChangeSwing={setSwing}
              onSelectPattern={handleSelectPattern}
              onNoteDown={handleNoteDown}
              onNoteUp={handleNoteUp}
            />
          </section>
        )}

        {/* SAMPLER DJ: 2-deck performance controller with scratch platters + AI Loop Lab */}
        {activeTab === 'dj' && (
          <DjControllerTab studioSteps={steps} studioBpm={bpm} onToast={showToast} />
        )}

        {/* FOCUSED HAPTICS & 3D SPATIAL VIEW */}
        {activeTab === 'haptic' && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <HapticResonancePanel
              config={hapticConfig}
              telemetry={hapticTelemetry}
              onChange={handleHapticChange}
              onTestPulse={handleTestHapticPulse}
            />
            <SpatialPad3D
              spatial={spatial}
              liveOrbitPos={liveOrbitPos}
              onChange={(patch) => setSpatial((prev) => ({ ...prev, ...patch }))}
            />
          </section>
        )}

        {/* FOCUSED BASS LIBRARY VIEW */}
        {activeTab === 'library' && (
          <section className="bg-[#11141c] border border-[#1f2532] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100 font-[var(--font-display)]">
                  Biblioteka Niskich Tonów ({allPresets.length} brzmień)
                </h2>
                <p className="text-xs text-slate-400">
                  Kliknij dowolny preset, aby załadować parametry oscylatorów, obwiedni i odsłuchać niski ton
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveUserPreset}
                className="hw-btn px-3 py-1.5 text-xs font-semibold rounded bg-amber-500 text-slate-950 hover:bg-amber-400"
              >
                Zapisz Aktualne Brzmienie
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {allPresets.map((preset) => {
                const isSelected = preset.id === activePresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`hw-btn text-left p-4 rounded-md border flex flex-col justify-between gap-3 ${
                      isSelected
                        ? 'bg-amber-500/12 border-amber-500/50'
                        : 'bg-[#0b0e14] border-[#1f2634] hover:border-[#344059]'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-100">{preset.name}</h3>
                        <span className="text-[10px] font-mono text-amber-400 shrink-0">
                          {preset.synth.baseFrequency?.toFixed(1) ?? '55.0'} Hz
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{preset.description}</p>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 pt-2 border-t border-[#191f2c]">
                      <span>{preset.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{preset.synth.osc1Wave ?? 'saw'}</span>
                      <span aria-hidden="true">·</span>
                      <span>A {Math.round(preset.ampEnv.attack * 1000)}ms</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {/* Quiet minimal footer */}
      <footer className="border-t border-[#181d29] px-4 sm:px-6 py-3 mt-4">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Rezonans Studio · Syntezator niskich tonów i wizualizacja membrany 3D</span>
          <span>Skróty klawiszowe: Z–M oraz Q–I (gra na żywo) · Przeciągnij myszą na membranie 3D, aby obrócić kamerę</span>
        </div>
      </footer>

      {/* WAV & MIDI Export Modal */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        projectName={activePreset.name}
        synth={synth}
        ampEnv={ampEnv}
        filterEnv={filterEnv}
        spatial={spatial}
        vstRack={vstRack}
        steps={steps}
        bpm={bpm}
        swing={swing}
        customIrBuffer={audioEngine.getCustomIrBuffer()}
        recordedMidi={recordedMidi}
        lastLiveWav={lastLiveWav}
      />
    </div>
  );
}
