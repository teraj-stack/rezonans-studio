/**
 * Shared (browser + server) types and a deterministic procedural generator for
 * short synthesized loops. The server uses `buildProceduralLoop` as a fallback
 * when Gemini is unavailable; the client uses it offline and for "variations".
 */

export type LoopRole = 'lead' | 'bass' | 'arp' | 'chords' | 'pad' | 'drums';

export type InstrumentId =
  | 'sub-bass'
  | 'acid'
  | 'reese'
  | 'pluck'
  | 'saw-lead'
  | 'square-lead'
  | 'bell'
  | 'pad'
  | 'organ'
  | 'vox'
  | 'chip'
  | 'drum-909'
  | 'drum-808'
  | 'drum-lofi'
  | 'piano'
  | 'bass-808'
  | 'brass';

export const INSTRUMENTS: { id: InstrumentId; label: string; roles: LoopRole[] }[] = [
  { id: 'sub-bass', label: 'Sub Bas', roles: ['bass'] },
  { id: 'acid', label: 'Acid 303', roles: ['bass', 'lead', 'arp'] },
  { id: 'reese', label: 'Reese Bas', roles: ['bass'] },
  { id: 'pluck', label: 'Pluck', roles: ['lead', 'arp', 'chords'] },
  { id: 'saw-lead', label: 'Supersaw Lead', roles: ['lead', 'chords'] },
  { id: 'square-lead', label: 'Square Lead', roles: ['lead', 'arp'] },
  { id: 'bell', label: 'FM Dzwon', roles: ['lead', 'arp'] },
  { id: 'pad', label: 'Pad Analogowy', roles: ['pad', 'chords'] },
  { id: 'organ', label: 'Organy House', roles: ['chords', 'lead'] },
  { id: 'vox', label: 'Vox Formant', roles: ['lead', 'chords', 'pad'] },
  { id: 'chip', label: 'Chiptune', roles: ['lead', 'arp', 'bass'] },
  { id: 'bass-808', label: '808 Bas (ciężki)', roles: ['bass'] },
  { id: 'piano', label: 'Pianino Rhodes', roles: ['chords', 'lead'] },
  { id: 'brass', label: 'Sekcja Dęta', roles: ['chords', 'lead'] },
  { id: 'drum-909', label: 'Perkusja 909', roles: ['drums'] },
  { id: 'drum-808', label: 'Perkusja 808', roles: ['drums'] },
  { id: 'drum-lofi', label: 'Perkusja Lo-Fi', roles: ['drums'] },
];

export const DEFAULT_INSTRUMENT: Record<LoopRole, InstrumentId> = {
  lead: 'saw-lead',
  bass: 'sub-bass',
  arp: 'pluck',
  chords: 'organ',
  pad: 'pad',
  drums: 'drum-909',
};

export const ROLE_LABEL: Record<LoopRole, string> = {
  lead: 'Melodia',
  bass: 'Bas',
  arp: 'Arpeggio',
  chords: 'Akordy',
  pad: 'Pad',
  drums: 'Perkusja',
};

/** Drum MIDI mapping used by the loop renderer. */
export const DRUM_MAP: Record<number, string> = {
  36: 'Kick',
  37: 'Rim',
  38: 'Snare',
  39: 'Clap',
  42: 'Hi-hat',
  46: 'Open hat',
  45: 'Tom L',
  50: 'Tom H',
  49: 'Crash',
  51: 'Ride',
  56: 'Cowbell',
};

export interface LoopNote {
  step: number; // 16th-note index from loop start
  midi: number;
  len: number; // in 16th steps
  vel: number; // 0.1 - 1
}

export interface LoopPart {
  id: string;
  role: LoopRole;
  instrument: InstrumentId;
  notes: LoopNote[];
  gain?: number;
  muted?: boolean;
}

export interface AiLoop {
  id: string;
  title: string;
  description: string;
  bpm: number;
  key: string; // e.g. "A moll", "F# dur"
  bars: number; // 1, 2, 4, 8
  parts: LoopPart[];
  model?: string;
  swing?: number; // 0 - 0.6
  crackle?: boolean; // vinyl crackle + hiss layer
}

const NOTE_INDEX: Record<string, number> = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11, H: 11,
};

export function parseKey(key: string): { root: number; minor: boolean } | null {
  const m = String(key || '').trim().match(/^([A-Ha-h])([#b♯♭]?)\s*(.*)$/);
  if (!m) return null;
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2];
  const name = m[1].toUpperCase() + (acc === '#' ? '#' : acc === 'b' ? 'B' : '');
  let root = NOTE_INDEX[name];
  if (root === undefined) root = NOTE_INDEX[m[1].toUpperCase()] ?? 9;
  const rest = m[3].toLowerCase();
  const minor = /moll|min|m$|^m\b|minor/.test(rest) || (rest === '' && m[1] === m[1].toLowerCase());
  return { root, minor };
}

export function scaleFor(key: string): { root: number; scale: number[]; minor: boolean } {
  const pk = parseKey(key) ?? { root: 9, minor: true };
  return {
    root: pk.root,
    minor: pk.minor,
    scale: pk.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11],
  };
}

/** Snap a midi note to the nearest scale degree of key. */
export function snapToScale(midi: number, key: string): number {
  const { root, scale } = scaleFor(key);
  let best = midi;
  let bestD = 99;
  for (let d = -2; d <= 2; d++) {
    const m = midi + d;
    if (scale.includes((((m - root) % 12) + 12) % 12) && Math.abs(d) < bestD) {
      best = m;
      bestD = Math.abs(d);
    }
  }
  return best;
}

// Small seeded PRNG so procedural loops are reproducible for a given prompt
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function degreeToMidi(root: number, scale: number[], baseOct: number, degree: number): number {
  const oct = Math.floor(degree / scale.length);
  const idx = ((degree % scale.length) + scale.length) % scale.length;
  return 12 * (baseOct + 1) + root + scale[idx] + 12 * oct;
}

/** Deterministic procedural loop generator (fallback when AI is unavailable). */
export function buildProceduralLoop(opts: {
  prompt: string;
  bpm: number;
  key: string;
  bars: number;
  roles: LoopRole[];
  seed?: number;
}): AiLoop {
  const { prompt, bpm, key, bars } = opts;
  const roles = opts.roles.length ? opts.roles : (['lead', 'bass', 'drums'] as LoopRole[]);
  const rnd = mulberry32((opts.seed ?? 0) ^ hashString(prompt + key + bpm + bars + roles.join()));
  const { root, scale, minor } = scaleFor(key);
  const total = bars * 16;
  const lower = prompt.toLowerCase();
  const chill = /chill|ambient|lofi|lo-fi|spok|relaks|deep|soul/.test(lower);
  const hard = /techno|hard|acid|rave|trance|mocn|industrial/.test(lower);
  const progression = minor ? [0, 5, 2, 6] : [0, 4, 5, 3]; // i-VI-III-VII / I-V-vi-IV (degrees)
  const parts: LoopPart[] = [];

  for (const role of roles) {
    const notes: LoopNote[] = [];
    if (role === 'drums') {
      for (let s = 0; s < total; s++) {
        const inBar = s % 16;
        if (chill ? inBar === 0 || inBar === 10 : inBar % 4 === 0) notes.push({ step: s, midi: 36, len: 1, vel: inBar === 0 ? 1 : 0.9 });
        if (inBar === 4 || inBar === 12) notes.push({ step: s, midi: chill ? 38 : 39, len: 1, vel: 0.85 });
        if (inBar % 2 === 0 && !(hard && inBar % 4 === 2)) notes.push({ step: s, midi: 42, len: 1, vel: 0.45 + rnd() * 0.25 });
        if (hard && inBar % 4 === 2) notes.push({ step: s, midi: 46, len: 2, vel: 0.65 });
        if (!chill && rnd() < 0.08) notes.push({ step: s, midi: 37, len: 1, vel: 0.5 });
      }
    } else if (role === 'bass') {
      const pattern = hard ? [0, 2, 3, 6, 8, 10, 11, 14] : chill ? [0, 6, 10] : [0, 3, 6, 8, 11, 14];
      for (let b = 0; b < bars; b++) {
        const chord = progression[b % progression.length];
        for (const p of pattern) {
          const oct = hard && p % 4 === 2 ? 1 : 0;
          notes.push({ step: b * 16 + p, midi: degreeToMidi(root, scale, 1, chord) + 12 * oct, len: chill ? 4 : 2, vel: p === 0 ? 1 : 0.8 });
        }
      }
    } else if (role === 'chords' || role === 'pad') {
      for (let b = 0; b < bars; b++) {
        const chord = progression[b % progression.length];
        const hits = role === 'pad' ? [0] : chill ? [0, 6, 10] : [2, 6, 10, 14];
        for (const h of hits) {
          for (const d of [0, 2, 4]) {
            notes.push({ step: b * 16 + h, midi: degreeToMidi(root, scale, 3, chord + d), len: role === 'pad' ? 16 : 2, vel: 0.7 });
          }
        }
      }
    } else if (role === 'arp') {
      for (let b = 0; b < bars; b++) {
        const chord = progression[b % progression.length];
        const shape = [0, 2, 4, 7, 4, 2];
        for (let s = 0; s < 16; s += chill ? 2 : 1) {
          notes.push({ step: b * 16 + s, midi: degreeToMidi(root, scale, 4, chord + shape[(s / (chill ? 2 : 1)) % shape.length]), len: 1, vel: 0.6 + (s % 4 === 0 ? 0.3 : 0) });
        }
      }
    } else {
      // lead: motif of 2 bars repeated with variation
      const motifLen = Math.min(total, 32);
      const motif: LoopNote[] = [];
      let deg = Math.floor(rnd() * 3);
      for (let s = 0; s < motifLen; ) {
        const len = [1, 2, 2, 3, 4][Math.floor(rnd() * 5)];
        if (rnd() > (chill ? 0.45 : 0.3)) {
          motif.push({ step: s, midi: degreeToMidi(root, scale, 4, deg), len: Math.min(len, motifLen - s), vel: 0.65 + rnd() * 0.3 });
        }
        deg += [-2, -1, -1, 1, 1, 2, 0][Math.floor(rnd() * 7)];
        deg = Math.max(-3, Math.min(9, deg));
        s += len;
      }
      for (let off = 0; off < total; off += motifLen) {
        for (const n of motif) {
          if (off + n.step >= total) continue;
          const vary = off > 0 && rnd() < 0.25 ? (rnd() < 0.5 ? -1 : 1) : 0;
          notes.push({ ...n, step: off + n.step, midi: snapToScale(n.midi + vary * 2, key) });
        }
      }
    }
    parts.push({ id: `${role}-${Math.floor(rnd() * 1e6)}`, role, instrument: hard && role === 'bass' ? 'acid' : DEFAULT_INSTRUMENT[role], notes, gain: 1 });
  }

  return {
    id: `loop-${Date.now().toString(36)}-${Math.floor(rnd() * 1e4)}`,
    title: `Loop ${key} ${bpm} BPM`,
    description: `Proceduralna pętla ${bars} takt(y) w tonacji ${key} — ${roles.map((r) => ROLE_LABEL[r]).join(', ')}.`,
    bpm,
    key,
    bars,
    parts,
    swing: chill ? 0.18 : 0,
    model: 'Rezonans Procedural Composer',
  };
}

/** Clamp/clean an untrusted loop object (from AI). */
export function sanitizeLoop(raw: unknown, fallback: { bpm: number; key: string; bars: number }): AiLoop | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const bars = [1, 2, 4, 8].includes(Number(r.bars)) ? Number(r.bars) : fallback.bars;
  const total = bars * 16;
  const partsIn = Array.isArray(r.parts) ? r.parts : [];
  const validInstr = new Set(INSTRUMENTS.map((i) => i.id));
  const validRoles: LoopRole[] = ['lead', 'bass', 'arp', 'chords', 'pad', 'drums'];
  const parts: LoopPart[] = [];
  partsIn.forEach((p: any, idx: number) => {
    const role: LoopRole = validRoles.includes(p?.role) ? p.role : 'lead';
    const instrument: InstrumentId = validInstr.has(p?.instrument) ? p.instrument : DEFAULT_INSTRUMENT[role];
    const notes: LoopNote[] = (Array.isArray(p?.notes) ? p.notes : [])
      .map((n: any) => ({
        step: Math.round(Number(n?.step)),
        midi: Math.round(Number(n?.midi)),
        len: Math.max(1, Math.round(Number(n?.len) || 1)),
        vel: Math.max(0.1, Math.min(1, Number(n?.vel) || 0.8)),
      }))
      .filter((n: LoopNote) => Number.isFinite(n.step) && Number.isFinite(n.midi) && n.step >= 0 && n.step < total && n.midi >= 24 && n.midi <= 96)
      .map((n: LoopNote) => ({ ...n, len: Math.min(n.len, total) }))
      .slice(0, 256);
    if (notes.length) parts.push({ id: `${role}-${idx}-${Date.now().toString(36)}`, role, instrument, notes, gain: 1 });
  });
  if (!parts.length) return null;
  return {
    id: `loop-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`,
    title: String(r.title || 'AI Loop').slice(0, 60),
    description: String(r.description || '').slice(0, 240),
    bpm: fallback.bpm,
    key: String(r.key || fallback.key).slice(0, 12),
    bars,
    parts,
    swing: Math.max(0, Math.min(0.6, Number(r.swing) || 0)),
  };
}

/** Local "variation" mutation of an existing loop (keeps rhythm feel, changes notes). */
export function mutateLoop(loop: AiLoop, amount = 0.3, seed = Date.now()): AiLoop {
  const rnd = mulberry32(seed);
  const total = loop.bars * 16;
  const parts = loop.parts.map((p) => {
    if (p.role === 'drums') {
      const notes = p.notes.filter((n) => n.midi === 36 || rnd() > amount * 0.5);
      for (let s = 0; s < total; s++) {
        if (rnd() < amount * 0.08) notes.push({ step: s, midi: [42, 37, 46, 39][Math.floor(rnd() * 4)], len: 1, vel: 0.4 + rnd() * 0.4 });
      }
      return { ...p, notes };
    }
    const { scale, root } = scaleFor(loop.key);
    const notes = p.notes.map((n) => {
      if (rnd() > amount) return n;
      const dir = rnd() < 0.5 ? -1 : 1;
      let m = n.midi + dir;
      for (let k = 0; k < 3 && !scale.includes((((m - root) % 12) + 12) % 12); k++) m += dir;
      return { ...n, midi: m, vel: Math.max(0.3, Math.min(1, n.vel + (rnd() - 0.5) * 0.2)) };
    });
    return { ...p, notes };
  });
  return { ...loop, id: `loop-${Date.now().toString(36)}-${Math.floor(rnd() * 1e4)}`, title: `${loop.title.replace(/ \(wariacja.*\)$/, '')} (wariacja)`, parts };
}
