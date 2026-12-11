import { DjTrack } from './DjEngine';
import { AiLoop, buildProceduralLoop } from './loopModel';
import { computeBandPeaks, computePeaks, estimateBpm, renderLoop, tileBuffer } from './loopSynth';

let counter = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export function makeTrack(buffer: AudioBuffer, meta: Pick<DjTrack, 'title' | 'source' | 'bpm' | 'key' | 'firstBeat'> & { loop?: AiLoop }): DjTrack {
  const binSec = 1 / 150;
  return {
    id: uid('trk'),
    ...meta,
    duration: buffer.duration,
    buffer,
    peaks: computePeaks(buffer, 1200),
    bands: { ...computeBandPeaks(buffer, binSec), binSec },
  };
}

export async function trackFromFile(file: File, ctx: BaseAudioContext): Promise<DjTrack> {
  const ab = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(ab);
  const { bpm, firstBeat } = estimateBpm(buffer);
  return makeTrack(buffer, { title: file.name.replace(/\.[^.]+$/, ''), source: 'file', bpm, key: '', firstBeat });
}

export async function trackFromLoop(loop: AiLoop, buffer: AudioBuffer, repeats: number): Promise<DjTrack> {
  const tiled = repeats > 1 ? tileBuffer(buffer, repeats) : buffer;
  return makeTrack(tiled, { title: loop.title, source: 'ai', bpm: loop.bpm, key: loop.key, firstBeat: 0, loop });
}

/** Builds two demo grooves (procedural, offline) so the decks are playable immediately. */
export async function buildDemoTracks(): Promise<DjTrack[]> {
  const specs = [
    { prompt: 'deep house groove z organami', bpm: 124, key: 'A moll', roles: ['drums', 'bass', 'chords', 'lead'] as const, title: 'Demo A — Deep House 124' },
    { prompt: 'acid techno rave', bpm: 126, key: 'E moll', roles: ['drums', 'bass', 'arp'] as const, title: 'Demo B — Acid Techno 126' },
  ];
  const out: DjTrack[] = [];
  for (const s of specs) {
    const loop = buildProceduralLoop({ prompt: s.prompt, bpm: s.bpm, key: s.key, bars: 4, roles: [...s.roles], seed: 7 });
    loop.title = s.title;
    const intro = { ...loop, parts: loop.parts.filter((p) => p.role === 'drums') };
    const [bufFull, bufIntro] = await Promise.all([renderLoop(loop), renderLoop(intro)]);
    // structure: 8 bars drums intro + 24 bars full + 8 bars drums outro
    const len = bufFull.length;
    const total = new AudioBuffer({ length: len * 10, numberOfChannels: 2, sampleRate: bufFull.sampleRate });
    const order = [bufIntro, bufIntro, bufFull, bufFull, bufFull, bufFull, bufFull, bufFull, bufIntro, bufIntro];
    for (let ch = 0; ch < 2; ch++) {
      const dst = total.getChannelData(ch);
      order.forEach((b, k) => dst.set(b.getChannelData(ch), k * len));
    }
    out.push(makeTrack(total, { title: s.title, source: 'demo', bpm: s.bpm, key: s.key, firstBeat: 0, loop }));
  }
  return out;
}
