import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { buildProceduralLoop, INSTRUMENTS, LoopRole, sanitizeLoop } from './src/dj/loopModel';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const GEMINI_MODEL_CASCADE = [
  process.env.GEMINI_AUDIO_MODEL || 'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

let lyriaCooldownUntil = 0;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

const app = express();
app.use(express.json({ limit: '18mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithGeminiCascade(
  ai: GoogleGenAI,
  contents: unknown,
  config: Record<string, unknown>,
  timeoutMs = 5500
): Promise<{ text: string; model: string }> {
  let lastErr: unknown = null;
  for (const model of GEMINI_MODEL_CASCADE) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: contents as never,
          config: config as never,
        }),
        timeoutMs,
        model
      );
      const rawText = (response.text ?? '').trim();
      if (rawText) {
        return { text: rawText, model };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Wszystkie modele Gemini są chwilowo przeciążone.');
}

function buildProceduralStudioComposition(
  prompt: string,
  bpm: number,
  musicalKey: string,
  durationSec: number
) {
  const rootMap: Record<string, number> = {
    C: 36, D: 38, E: 40, F: 41, G: 43, A: 33, B: 35,
  };
  const keyClean = musicalKey.trim();
  const letter = (keyClean[0] || 'A').toUpperCase();
  const isMajor = /dur|maj/i.test(keyClean);
  const rootMidi = rootMap[letter] ?? 33;
  const scale = isMajor ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midiName = (m: number) => `${noteNames[m % 12]}${Math.floor(m / 12) - 1}`;

  const beatSec = 60 / bpm;
  const sixteenth = beatSec / 4;
  const totalSteps = Math.max(16, Math.floor(durationSec / sixteenth));
  const lower = prompt.toLowerCase();
  const isAmbient = /ambient|relaks|medyt|spokoj|432|terap|klinicz/.test(lower);
  const isTechno = /techno|klub|mocn|trans/.test(lower);

  const subNotes = [];
  const harmNotes = [];
  const leadNotes = [];
  const rhythmNotes = [];

  const bassPattern = isAmbient
    ? [0, -1, -1, -1, 0, -1, -1, -1, 5, -1, -1, -1, 3, -1, -1, -1]
    : isTechno
    ? [0, -1, 0, 0, -1, 0, -1, 0, 5, -1, 5, 0, -1, 3, -1, 2]
    : [0, -1, -1, 0, -1, -1, 4, -1, 5, -1, -1, 3, -1, -1, 2, -1];

  const leadPattern = isAmbient
    ? [4, -1, -1, 6, -1, -1, 2, -1, 4, -1, -1, 1, -1, -1, 0, -1]
    : [0, -1, 2, 4, -1, 5, 4, -1, 2, -1, 4, 6, -1, 4, 2, -1];

  for (let s = 0; s < totalSteps; s++) {
    const t = Number((s * sixteenth).toFixed(3));
    if (t >= durationSec - 0.15) break;
    const stepInBar = s % 16;

    const bDeg = bassPattern[stepInBar];
    if (bDeg >= 0) {
      const m = rootMidi + scale[bDeg % scale.length];
      subNotes.push({
        midi: m,
        noteName: midiName(m),
        startSec: t,
        durationSec: Number((sixteenth * (isAmbient ? 3.6 : 1.8)).toFixed(3)),
        velocity: stepInBar === 0 ? 0.92 : 0.78,
      });
    }

    if (stepInBar === 0 || stepInBar === 8) {
      const deg = stepInBar === 0 ? 0 : 4;
      const m = rootMidi + 12 + scale[deg % scale.length];
      harmNotes.push({
        midi: m,
        noteName: midiName(m),
        startSec: t,
        durationSec: Number((beatSec * (isAmbient ? 3.2 : 1.9)).toFixed(3)),
        velocity: 0.68,
      });
    }

    const lDeg = leadPattern[stepInBar];
    if (lDeg >= 0 && (isAmbient ? s % 2 === 0 : true)) {
      const m = rootMidi + 24 + scale[lDeg % scale.length];
      leadNotes.push({
        midi: m,
        noteName: midiName(m),
        startSec: t,
        durationSec: Number((sixteenth * (isAmbient ? 2.8 : 1.4)).toFixed(3)),
        velocity: 0.62 + ((s % 4) * 0.08),
      });
    }

    if (stepInBar % 4 === 0 && (!isAmbient || stepInBar === 0)) {
      rhythmNotes.push({ midi: 36, noteName: 'C2', startSec: t, durationSec: 0.22, velocity: 0.92 });
    }
    if (!isAmbient && (stepInBar === 4 || stepInBar === 12)) {
      rhythmNotes.push({ midi: 46, noteName: 'A#2', startSec: t, durationSec: 0.14, velocity: 0.76 });
    }
    if (!isAmbient && stepInBar % 2 === 1) {
      rhythmNotes.push({ midi: 60, noteName: 'C4', startSec: t, durationSec: 0.07, velocity: 0.48 });
    }
  }

  return {
    title: `Kompozycja Studyjna: ${prompt.slice(0, 36)}`,
    summary: `Wielowarstwowy utwór studyjny w tonacji ${keyClean} (${bpm} BPM) z głębokim sub-basem, przestrzenną harmonią i pulsującą sekcją rytmiczną.`,
    detectedKey: keyClean,
    estimatedBpm: bpm,
    genreMood: isAmbient
      ? 'Ambient / Rezonans Terapeutyczny'
      : isTechno
      ? 'Hypnotic Techno / Sub-Bas'
      : 'Dub Electronica / Studio Groove',
    acousticInsights: `Zbalansowana energia sub-basu w paśmie 35–120 Hz, szerokie akordy stereo i precyzyjnie zsynchronizowane transjenty w tempie ${bpm} BPM.`,
    productionTips: [
      'Użyj izolacji pasma Sub-Bas, aby przetestować wibracje membrany 3D w najniższym rejestrze.',
      'Wyślij linię główną do 16-krokowego sekwencera i dostrój filtr niskoprzepustowy.',
      'Wyeksportuj pojedynczą ścieżkę jako plik MIDI lub cały miks jako bezstratny WAV.',
    ],
    synthProfile: {
      reverbMix: isAmbient ? 0.44 : 0.26,
      delayMix: isAmbient ? 0.34 : 0.22,
      saturationDrive: isTechno ? 0.32 : 0.18,
      filterCutoffHz: isAmbient ? 1650 : 2850,
    },
    melodicLines: [
      { id: 'line-sub', name: 'Linia Sub-Basu', role: 'sub-bass', description: 'Głęboki fundament basowy zasilający membranę 3D', freqMinHz: 28, freqMaxHz: 150, suggestedWave: 'triangle', notes: subNotes },
      { id: 'line-harmony', name: 'Harmonia Przestrzenna', role: 'harmony', description: 'Ciepłe, szerokie akordy stereo z pogłosem', freqMinHz: 180, freqMaxHz: 1600, suggestedWave: 'sawtooth', notes: harmNotes },
      { id: 'line-lead', name: 'Melodia Główna', role: 'lead', description: 'Wyrazisty motyw melodyczny z echem dubowym', freqMinHz: 450, freqMaxHz: 4200, suggestedWave: 'sawtooth', notes: leadNotes },
      { id: 'line-rhythm', name: 'Puls Rytmiczny', role: 'rhythm', description: 'Stopa, werbel i hi-haty zsynchronizowane z BPM', freqMinHz: 45, freqMaxHz: 9500, suggestedWave: 'sine', notes: rhythmNotes },
    ],
  };
}

const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Krótki, sugestywny tytuł nagrania lub motywu muzycznego po polsku.',
    },
    summary: {
      type: Type.STRING,
      description: 'Zwięzły opis muzyczny i brzmieniowy nagrania (2–3 zdania po polsku).',
    },
    detectedKey: {
      type: Type.STRING,
      description: 'Wykryta tonacja muzyczna, np. "A moll" lub "D dur".',
    },
    estimatedBpm: {
      type: Type.NUMBER,
      description: 'Szacowane tempo utworu w BPM (40–200).',
    },
    genreMood: {
      type: Type.STRING,
      description: 'Styl muzyczny i charakter emocjonalny po polsku, np. "Głęboki dub / transowy sub-bas".',
    },
    acousticInsights: {
      type: Type.STRING,
      description: 'Analiza parametrów akustycznych: pasmo niskie, dynamika, obwiednia, transjenty i przestrzeń.',
    },
    productionTips: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Dokładnie 3 konkretne wskazówki produkcyjne po polsku.',
    },
    melodicLines: {
      type: Type.ARRAY,
      description:
        'Rozdzielenie melodii/utworu na 2 do 4 pojedynczych, niezależnych linii melodycznych / warstw (np. Sub-Bas, Melodia Główna, Harmonia, Puls Rytmiczny).',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          name: { type: Type.STRING, description: 'Nazwa linii melodycznej po polsku.' },
          role: {
            type: Type.STRING,
            description: 'Rola muzyczna: sub-bass, lead, harmony albo rhythm.',
          },
          description: {
            type: Type.STRING,
            description: 'Krótki opis charakteru tej pojedynczej linii melodycznej po polsku.',
          },
          freqMinHz: {
            type: Type.NUMBER,
            description: 'Dolna granica pasma tej warstwy w Hz (np. 30).',
          },
          freqMaxHz: {
            type: Type.NUMBER,
            description: 'Górna granica pasma tej warstwy w Hz (np. 180).',
          },
          suggestedWave: {
            type: Type.STRING,
            description: 'Sugerowany kształt fali syntezatora: sine, triangle, sawtooth lub square.',
          },
          notes: {
            type: Type.ARRAY,
            description: 'Sekwencja pojedynczych nut (4 do 24 zdarzeń) wchodzących w skład tej linii melodycznej.',
            items: {
              type: Type.OBJECT,
              properties: {
                midi: { type: Type.INTEGER, description: 'Numer nuty MIDI (24–84).' },
                noteName: { type: Type.STRING, description: 'Nazwa nuty, np. A1, C2, E3.' },
                startSec: { type: Type.NUMBER, description: 'Czas rozpoczęcia nuty w sekundach.' },
                durationSec: { type: Type.NUMBER, description: 'Czas trwania nuty w sekundach.' },
                velocity: { type: Type.NUMBER, description: 'Dynamika nuty 0.2–1.0.' },
              },
              required: ['midi', 'noteName', 'startSec', 'durationSec', 'velocity'],
            },
          },
        },
        required: [
          'id',
          'name',
          'role',
          'description',
          'freqMinHz',
          'freqMaxHz',
          'suggestedWave',
          'notes',
        ],
      },
    },
  },
  required: [
    'title',
    'summary',
    'detectedKey',
    'estimatedBpm',
    'genreMood',
    'acousticInsights',
    'productionTips',
    'melodicLines',
  ],
};

const MUSIC_COMPOSITION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    ...ANALYSIS_SCHEMA.properties,
    synthProfile: {
      type: Type.OBJECT,
      description: 'Parametry brzmieniowe silnika renderującego DSP dla tego utworu.',
      properties: {
        reverbMix: { type: Type.NUMBER, description: 'Poziom pogłosu 0.08–0.55.' },
        delayMix: { type: Type.NUMBER, description: 'Poziom echa stereo 0.05–0.45.' },
        saturationDrive: { type: Type.NUMBER, description: 'Ciepłe nasycenie analogowe 0.05–0.45.' },
        filterCutoffHz: { type: Type.NUMBER, description: 'Jasność filtra głównego 650–6500 Hz.' },
      },
      required: ['reverbMix', 'delayMix', 'saturationDrive', 'filterCutoffHz'],
    },
  },
  required: [...ANALYSIS_SCHEMA.required, 'synthProfile'],
};

app.post('/api/analyze-audio', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Brak skonfigurowanego klucza GEMINI_API_KEY po stronie serwera. Sprawdź plik .env.',
      });
      return;
    }

    const { audioBase64, mimeType, durationSec, acousticMetrics } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      acousticMetrics?: Record<string, unknown>;
    };

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Brak danych audio do analizy.' });
      return;
    }

    const allowedMimes = new Set(['audio/wav', 'audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/webm']);
    const safeMime = mimeType && allowedMimes.has(mimeType) ? mimeType : 'audio/wav';

    const dur = Math.max(0.5, Math.min(120, Number(durationSec) || 4));
    const metricsSummary = acousticMetrics ? JSON.stringify(acousticMetrics) : '{}';

    const promptText = `Jesteś profesjonalnym inżynierem dźwięku, muzykologiem i specjalistą od separacji linii melodycznych w polskim studiu syntezatorowym.
Przeanalizuj dokładnie załączone nagranie audio (czas trwania: ${dur.toFixed(2)} s) oraz wstępne pomiary DSP: ${metricsSummary}.

Twoje zadania:
1. Rozpoznaj charakter brzmieniowy, tonację, tempo (BPM), dynamikę oraz zachowanie niskich i wysokich tonów.
2. Rozdziel słyszalną melodię / utwór na 2 do 4 wyraźnych, pojedynczych linii melodycznych (np. "Linia Sub-Basu", "Melodia Główna", "Kontrapunkt / Harmonia", "Impuls Rytmiczny").
3. Dla KAŻDEJ rozdzielonej linii melodycznej:
   - Określ jej pasmo częstotliwości (freqMinHz, freqMaxHz) tak, aby można ją było odizolować filtrem pasmowym z nagrania.
   - Rozpisz jej konkretne nuty (midi 24–84, noteName, startSec od 0 do ${dur.toFixed(2)}, durationSec, velocity 0.3–1.0) ściśle dopasowane do czasu trwania nagrania i słyszanych wysokości dźwięków.
4. Wszystkie opisy, nazwy i wskazówki napisz po polsku w zwięzłym, profesjonalnym języku studyjnym.`;

    const { text: rawText, model: usedModel } = await generateWithGeminiCascade(
      ai,
      {
        parts: [
          {
            inlineData: {
              mimeType: safeMime,
              data: audioBase64,
            },
          },
          { text: promptText },
        ],
      },
      {
        responseMimeType: 'application/json',
        responseSchema: ANALYSIS_SCHEMA,
      }
    );

    const parsed = JSON.parse(rawText);
    res.json({ analysis: parsed, model: usedModel });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Nieznany błąd podczas analizy audio przez AI.';
    const status =
      message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('403') || message.includes('API_KEY')
        ? 403
        : 500;
    res.status(status).json({ error: message });
  }
});

// Dual-engine AI Music Generator: Google Lyria 3 (native audio) + Gemini 3.5 AI Composer cascade + Studio Fallback
app.post('/api/generate-music', async (req, res) => {
  try {
    const ai = getGeminiClient();

    const {
      prompt,
      bpm = 116,
      musicalKey = 'A moll',
      durationSec = 12,
      engineMode = 'auto',
    } = req.body as {
      prompt?: string;
      bpm?: number;
      musicalKey?: string;
      durationSec?: number;
      engineMode?: 'auto' | 'composer' | 'lyria';
    };

    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({ error: 'Wpisz opis muzyki, nastrój lub styl utworu do wygenerowania.' });
      return;
    }

    const safeBpm = Math.max(55, Math.min(180, Math.round(Number(bpm) || 116)));
    const safeDur = Math.max(6, Math.min(32, Math.round(Number(durationSec) || 12)));
    const safeKey = String(musicalKey || 'A moll').trim();

    let lyriaFallbackReason: string | null = null;

    // 1. Try native Google Lyria 3 Audio when requested or in auto mode (with 429 cooldown cache)
    const shouldTryLyria = ai && (engineMode === 'lyria' || (engineMode === 'auto' && Date.now() > lyriaCooldownUntil));
    if (ai && engineMode === 'auto' && Date.now() <= lyriaCooldownUntil) {
      lyriaFallbackReason = 'Limit darmowego planu Google Lyria 3 — szybki tryb Gemini AI Composer + DSP Studio';
    }
    if (shouldTryLyria) {
      const lyriaPrompt = `Instrumental studio music track. Description: ${cleanPrompt}. Key: ${safeKey}. Tempo: ${safeBpm} BPM. Rich low-end sub-bass resonance, clear melodic lead, harmonic atmosphere, crisp rhythmic groove, studio mastering quality.`;
      const lyriaModels = engineMode === 'lyria' ? ['lyria-3-clip-preview', 'lyria-3.5'] : ['lyria-3-clip-preview'];
      for (const lyriaModel of lyriaModels) {
        try {
          const lyriaRes = await withTimeout(
            ai.models.generateContent({
              model: lyriaModel,
              contents: lyriaPrompt,
              config: {
                responseModalities: ['AUDIO', 'TEXT'],
              },
            }),
            3500,
            lyriaModel
          );
          const parts = lyriaRes.candidates?.[0]?.content?.parts ?? [];
          const audioPart = parts.find((p) => p.inlineData?.data);
          if (audioPart?.inlineData?.data) {
            res.json({
              engine: 'lyria-3',
              model: lyriaModel,
              title: `Lyria AI — ${cleanPrompt.slice(0, 42)}`,
              audioBase64: audioPart.inlineData.data,
              mimeType: audioPart.inlineData.mimeType || 'audio/mpeg',
              durationSec: safeDur,
              bpm: safeBpm,
              detectedKey: safeKey,
            });
            return;
          }
        } catch (lyriaErr: unknown) {
          const msg = lyriaErr instanceof Error ? lyriaErr.message : String(lyriaErr);
          if (msg.includes('429') || msg.includes('quota')) { lyriaCooldownUntil = Date.now() + 10 * 60 * 1000; }
          lyriaFallbackReason = msg.includes('429') || msg.includes('quota')
            ? 'Limit darmowego planu Google Lyria 3 — użyto silnika Gemini AI Composer + DSP Studio'
            : `Lyria 3 niedostępna (${msg.slice(0, 80)})`;
          if (engineMode === 'lyria') {
            res.status(msg.includes('429') ? 429 : 502).json({
              error: `Model Google Lyria 3 zwrócił błąd: ${lyriaFallbackReason}. Przełącz silnik na „Auto” lub „Gemini 3.5 + DSP”, aby wygenerować utwór natychmiast.`,
            });
            return;
          }
        }
      }
    }

    // 2. Gemini AI Composer cascade -> Multi-track arrangement rendered via Offline Studio DSP
    const beatsTotal = (safeDur * safeBpm) / 60;
    const composerPrompt = `Jesteś wybitnym kompozytorem muzyki elektronicznej, ambientowej i filmowej oraz producentem w studiu syntezatorowym Rezonans Studio.
Skomponuj kompletny, spójny muzycznie utwór o czasie trwania dokładnie ${safeDur} sekund (${beatsTotal.toFixed(1)} uderzeń w tempie ${safeBpm} BPM), w tonacji ${safeKey}, dokładnie według opisu użytkownika:
"${cleanPrompt}"

WYMAGANIA MUZYCZNE (KLUCZOWE DLA JAKOŚCI AUDIO):
1. Stwórz DOKŁADNIE 4 wzajemnie zgrane rytmicznie i harmonicznie warstwy (melodicLines):
   - id: "line-sub", role: "sub-bass" (głęboka, ciepła linia sub-basu, MIDI 28–45, 8–20 nut, wyraźny puls w skali ${safeKey}, pasmo 28–150 Hz)
   - id: "line-harmony", role: "harmony" (przestrzenne akordy/pady lub dubowe staby, MIDI 48–69, 6–16 dźwięków z długim wybrzmieniem 1.2–3.5s, pasmo 180–1600 Hz)
   - id: "line-lead", role: "lead" (zapadająca w pamięć, muzykalna melodia główna lub hipnotyczne arpeggio, MIDI 57–81, 10–24 nuty z frazowaniem i oddechem, pasmo 450–4200 Hz)
   - id: "line-rhythm", role: "rhythm" (puls perkusyjny: MIDI 36 = stopa/kick, MIDI 46 = werbel/clap, MIDI 60 = hi-hat; 16–32 zdarzeń równo na siatce BPM ${safeBpm}, pasmo 45–9500 Hz)
2. Wszystkie czasy startSec muszą mieścić się w przedziale 0.0 do ${(safeDur - 0.25).toFixed(2)} s i być precyzyjnie zsynchronizowane z siatką tempa ${safeBpm} BPM (1 ćwierćnuta = ${(60 / safeBpm).toFixed(4)} s).
3. Ustaw synthProfile (reverbMix, delayMix, saturationDrive, filterCutoffHz) idealnie pod opisany klimat.
4. Wszystkie tytuły, opisy i wskazówki napisz po polsku.`;

    let composition: Record<string, unknown>;
    let usedModel = 'gemini-3.5-flash-lite';

    if (ai) {
      try {
        const result = await generateWithGeminiCascade(ai, composerPrompt, {
          temperature: 0.9,
          responseMimeType: 'application/json',
          responseSchema: MUSIC_COMPOSITION_SCHEMA,
        });
        composition = JSON.parse(result.text);
        usedModel = result.model;
      } catch {
        composition = buildProceduralStudioComposition(cleanPrompt, safeBpm, safeKey, safeDur);
        usedModel = 'Rezonans Studio Composer (lokalny fallback)';
        lyriaFallbackReason = 'Chwilowe przeciążenie chmury Google (503) — utwór skomponowany lokalnym silnikiem Rezonans';
      }
    } else {
      composition = buildProceduralStudioComposition(cleanPrompt, safeBpm, safeKey, safeDur);
      usedModel = 'Rezonans Studio Composer (offline)';
    }

    composition.estimatedBpm = safeBpm;
    res.json({
      engine: 'gemini-composer',
      model: usedModel,
      durationSec: safeDur,
      composition,
      lyriaFallbackReason,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Nieznany błąd podczas generowania muzyki przez AI.';
    res.status(500).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// DJ Sampler: AI short-loop composer (melodic lines / bass / drums on a 16th grid)
// ---------------------------------------------------------------------------
const LOOP_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: 'Krótki, chwytliwy tytuł pętli po polsku (max 5 słów).' },
    description: { type: Type.STRING, description: 'Jedno zdanie opisu charakteru pętli po polsku.' },
    key: { type: Type.STRING, description: 'Tonacja, np. "A moll" lub "F dur".' },
    swing: { type: Type.NUMBER, description: 'Swing 0.0–0.5 (0 = prosto).' },
    parts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          role: { type: Type.STRING, description: 'lead | bass | arp | chords | pad | drums' },
          instrument: { type: Type.STRING, description: 'Identyfikator instrumentu z listy dozwolonych.' },
          notes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                step: { type: Type.INTEGER, description: 'Indeks szesnastki od początku pętli (0-based).' },
                midi: { type: Type.INTEGER, description: 'Numer nuty MIDI.' },
                len: { type: Type.INTEGER, description: 'Długość w szesnastkach (1–16).' },
                vel: { type: Type.NUMBER, description: 'Dynamika 0.2–1.0.' },
              },
              required: ['step', 'midi', 'len', 'vel'],
            },
          },
        },
        required: ['role', 'instrument', 'notes'],
      },
    },
  },
  required: ['title', 'description', 'key', 'parts'],
};

app.post('/api/generate-loop', async (req, res) => {
  const body = req.body as { prompt?: string; bpm?: number; key?: string; bars?: number; roles?: string[]; seed?: number };
  const prompt = String(body.prompt || '').trim().slice(0, 400) || 'chwytliwa krótka melodia house';
  const bpm = Math.max(60, Math.min(180, Math.round(Number(body.bpm) || 124)));
  const key = String(body.key || 'A moll').slice(0, 12);
  const bars = [1, 2, 4, 8].includes(Number(body.bars)) ? Number(body.bars) : 2;
  const validRoles: LoopRole[] = ['lead', 'bass', 'arp', 'chords', 'pad', 'drums'];
  const roles = (Array.isArray(body.roles) ? body.roles : ['lead', 'bass', 'drums']).filter((r): r is LoopRole =>
    validRoles.includes(r as LoopRole)
  );
  const totalSteps = bars * 16;
  const fallback = () => buildProceduralLoop({ prompt, bpm, key, bars, roles, seed: Number(body.seed) || Date.now() });

  const ai = getGeminiClient();
  if (!ai) {
    res.json({ loop: fallback(), engine: 'procedural', note: 'Brak klucza GEMINI_API_KEY — użyto lokalnego kompozytora.' });
    return;
  }

  const instrList = INSTRUMENTS.map((i) => `${i.id} (${i.roles.join('/')})`).join(', ');
  const composerPrompt = `Jesteś producentem muzyki elektronicznej i DJ-em. Skomponuj KRÓTKĄ, ZAPĘTLAJĄCĄ SIĘ BEZ SZWU pętlę do samplera DJ.
Opis użytkownika: "${prompt}"
Tempo: ${bpm} BPM. Tonacja: ${key}. Długość: ${bars} takt(y) = ${totalSteps} szesnastek (step 0..${totalSteps - 1}).
Warstwy do stworzenia (dokładnie te role, każda jako osobny element parts): ${roles.join(', ')}.
Dozwolone instrumenty: ${instrList}.

ZASADY:
- Wszystkie nuty melodyczne muszą należeć do skali ${key}. Melodia (lead) ma być chwytliwa, z wyraźnym motywem i odpowiedzią (call & response), zakres MIDI 60–84.
- bass: MIDI 28–48, rytmicznie zgrany ze stopą. arp: MIDI 60–88, gęsty puls szesnastkowy. chords/pad: akordy 3–4 dźwiękowe w MIDI 48–72 (kilka nut z tym samym step).
- drums: tylko MIDI 36=kick, 37=rim, 38=snare, 39=clap, 42=hi-hat, 46=open hat, 49=crash, 51=ride, 56=cowbell. Groove dopasowany do opisu.
- step + len nie może przekraczać ${totalSteps}. Ostatni takt ma płynnie przechodzić w pierwszy (pętla).
- Tytuł i opis po polsku.`;

  try {
    const result = await generateWithGeminiCascade(
      ai,
      composerPrompt,
      { temperature: 1.0, responseMimeType: 'application/json', responseSchema: LOOP_SCHEMA },
      15000
    );
    const loop = sanitizeLoop(JSON.parse(result.text), { bpm, key, bars });
    if (!loop) throw new Error('Pusta odpowiedź modelu');
    loop.model = result.model;
    res.json({ loop, engine: 'gemini' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.json({ loop: fallback(), engine: 'procedural', note: `Gemini niedostępny (${msg.slice(0, 90)}) — użyto lokalnego kompozytora.` });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Rezonans Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
