/**
 * Built-in classic loop library (all patterns written here and synthesized
 * offline by loopSynth — no third-party samples, no copyrighted recordings).
 */
import { AiLoop, InstrumentId, LoopNote, LoopPart, LoopRole } from './loopModel';

type N = [number, number, number?, number?]; // step, midi, len, vel

/** Drum lane from a 16-char-per-bar grid: X = accent, x = normal, o = ghost, . = rest */
function lane(grid: string, midi: number, bars: number): LoopNote[] {
  const g = grid.replace(/\s|\|/g, '');
  const out: LoopNote[] = [];
  const total = bars * 16;
  for (let s = 0; s < total; s++) {
    const c = g[s % g.length];
    if (c === 'X') out.push({ step: s, midi, len: 1, vel: 1 });
    else if (c === 'x') out.push({ step: s, midi, len: 1, vel: 0.8 });
    else if (c === 'o') out.push({ step: s, midi, len: 1, vel: 0.45 });
  }
  return out;
}

function notes(list: N[]): LoopNote[] {
  return list.map(([step, midi, len = 2, vel = 0.85]) => ({ step, midi, len, vel }));
}

/** chord helper: same step, several midi notes */
function chord(step: number, midis: number[], len: number, vel = 0.7): N[] {
  return midis.map((m) => [step, m, len, vel] as N);
}

function part(role: LoopRole, instrument: InstrumentId, n: LoopNote[], gain = 1): LoopPart {
  return { id: `${role}-${instrument}-${Math.random().toString(36).slice(2, 7)}`, role, instrument, notes: n, gain };
}

export interface ClassicLoop extends AiLoop {
  genre: string;
  heavy?: boolean;
}

const Am7 = [57, 60, 64, 67];
const Dm7 = [50, 53, 57, 60];
const Fmaj7 = [53, 57, 60, 64];
const Em7 = [52, 55, 59, 62];
const Cm = [48, 51, 55];
const Fm = [53, 56, 60];
const Gm = [55, 58, 62];

export function buildClassicLibrary(): ClassicLoop[] {
  const L: ClassicLoop[] = [];
  const add = (l: Omit<ClassicLoop, 'id'>) => L.push({ ...l, id: `classic-${L.length}` });

  // 1. Boom bap classic
  add({
    title: 'Boom Bap Klasyk',
    genre: 'Hip-Hop',
    description: 'Klasyczny nowojorski boom bap: ciężka stopa, trzaskający werbel, swing i winylowy szum.',
    bpm: 90, key: 'D moll', bars: 2, swing: 0.32, crackle: true,
    parts: [
      part('drums', 'drum-lofi', [
        ...lane('X......x..x..... X.x.......x.....', 36, 2),
        ...lane('....X.......X... ....X.......X..o', 38, 2),
        ...lane('x.x.x.x.x.x.x.x.', 42, 2),
        ...lane('..............o.', 46, 2),
      ]),
      part('bass', 'sub-bass', notes([[0, 38, 3], [7, 38, 1], [10, 41, 3], [16, 36, 3], [18, 36, 1], [26, 43, 4]])),
      part('chords', 'piano', notes([...chord(0, Dm7, 6), ...chord(10, Dm7, 2, 0.5), ...chord(16, [48, 52, 55, 58], 6), ...chord(26, [48, 52, 55, 58], 2, 0.5)])),
    ],
  });

  // 2. Heavy boom bap with deep 808
  add({
    title: 'Ciężki Boom Bap 808',
    genre: 'Hip-Hop', heavy: true,
    description: 'Mroczny, ciężki boom bap z głębokim, przesterowanym basem 808 pod każdą stopą.',
    bpm: 86, key: 'C moll', bars: 2, swing: 0.25, crackle: true,
    parts: [
      part('drums', 'drum-808', [
        ...lane('X.....X...X..... X.....X..X......', 36, 2),
        ...lane('....X.......X... ....X.......X...', 39, 2),
        ...lane('....x.......x... ....x.......x...', 38, 2),
        ...lane('x.xox.xox.xox.xo', 42, 2),
      ], 0.9),
      part('bass', 'bass-808', notes([[0, 36, 5, 1], [6, 36, 3], [10, 39, 5], [16, 36, 5, 1], [22, 34, 3], [25, 31, 6, 1]]), 1.1),
      part('chords', 'piano', notes([...chord(0, Cm, 8, 0.55), ...chord(8, [46, 50, 53], 8, 0.5), ...chord(16, Fm.map((m) => m - 12), 8, 0.55), ...chord(24, Gm.map((m) => m - 12), 8, 0.5)])),
    ],
  });

  // 3. Heavy trap 808
  add({
    title: 'Trap 808 — Głęboki Bas',
    genre: 'Hip-Hop', heavy: true,
    description: 'Ciężki trap w half-time: rolki hi-hatów, clap na 3, długie dudniące 808 z opadającym strojem.',
    bpm: 140, key: 'F moll', bars: 2, swing: 0,
    parts: [
      part('drums', 'drum-808', [
        ...lane('X.........X..... X......X..X.....', 36, 2),
        ...lane('........X....... ........X.......', 39, 2),
        ...lane('x.x.x.x.xxx.x.x. x.x.x.xxx.x.xxxx', 42, 2),
        ...lane('......o......... ..............o.', 46, 2),
      ], 0.9),
      part('bass', 'bass-808', notes([[0, 29, 9, 1], [10, 29, 5], [16, 32, 6, 1], [23, 29, 3], [26, 27, 6]]), 1.15),
      part('lead', 'bell', notes([[0, 72, 2], [3, 75, 2], [6, 77, 2], [8, 80, 4], [16, 72, 2], [19, 75, 2], [22, 79, 2], [24, 77, 6]]), 0.6),
    ],
  });

  // 4. West Coast G-funk
  add({
    title: 'West Coast G-Funk',
    genre: 'Hip-Hop',
    description: 'Leniwy G-funk: 808, wysoki piszczący syntezator, sprężysty bas i ciepłe Rhodes.',
    bpm: 94, key: 'E moll', bars: 2, swing: 0.2,
    parts: [
      part('drums', 'drum-808', [
        ...lane('X......X..X..... X......X.X......', 36, 2),
        ...lane('....X.......X... ....X.......X...', 39, 2),
        ...lane('x.x.x.x.x.x.x.x.', 42, 2),
      ]),
      part('bass', 'bass-808', notes([[0, 40, 3, 1], [3, 40, 1], [6, 43, 2], [10, 45, 3], [16, 38, 3, 1], [19, 38, 1], [22, 40, 2], [26, 47, 3]]), 0.9),
      part('chords', 'piano', notes([...chord(0, Em7, 8, 0.5), ...chord(16, [50, 54, 57, 60], 8, 0.5)])),
      part('lead', 'saw-lead', notes([[0, 83, 6, 0.6], [8, 81, 2, 0.6], [10, 79, 6, 0.6], [16, 78, 6, 0.6], [24, 79, 4, 0.6], [28, 76, 4, 0.6]]), 0.55),
    ],
  });

  // 5. Minimal click beat
  add({
    title: 'Minimal Click Beat',
    genre: 'Hip-Hop', heavy: true,
    description: 'Ultra-minimalny bit z kliknięciami rimshotu, pustą przestrzenią i potężnym basem 808.',
    bpm: 92, key: 'G moll', bars: 2, swing: 0.12,
    parts: [
      part('drums', 'drum-808', [
        ...lane('X.........X..... ..X.......X.....', 36, 2),
        ...lane('....x.......x... ....x.......x...', 38, 2),
        ...lane('..x..x....x..x.. ..x..x...x..x.x.', 37, 2),
      ]),
      part('bass', 'bass-808', notes([[0, 31, 6, 1], [10, 31, 4], [18, 34, 6, 1], [26, 29, 6]]), 1.1),
    ],
  });

  // 6. Old school electro
  add({
    title: 'Old School Electro',
    genre: 'Electro',
    description: 'Elektro z lat 80.: 808 z krowim dzwonkiem, robotyczny bas i chiptune arpeggio.',
    bpm: 118, key: 'A moll', bars: 2,
    parts: [
      part('drums', 'drum-808', [
        ...lane('X.....X...X..... X.....X...X..X..', 36, 2),
        ...lane('....X.......X...', 39, 2),
        ...lane('x.xxx.xxx.xxx.xx', 42, 2),
        ...lane('...x......x..... .......x..x.....', 56, 2),
      ]),
      part('bass', 'chip', notes([[0, 33, 2], [3, 33, 1], [6, 45, 2], [10, 33, 2], [12, 43, 2], [16, 36, 2], [19, 36, 1], [22, 48, 2], [26, 38, 2], [28, 40, 2]]), 0.8),
      part('arp', 'square-lead', notes([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30].map((s, k) => [s, [69, 72, 76, 72][k % 4] + (s >= 16 ? -2 : 0), 1, 0.6] as N)), 0.5),
    ],
  });

  // 7. Lo-fi chill
  add({
    title: 'Lo-Fi Chill',
    genre: 'Lo-Fi',
    description: 'Ciepły lo-fi: miękka perkusja z dużym swingiem, akordy Rhodes jazz i trzaski winylu.',
    bpm: 80, key: 'A moll', bars: 2, swing: 0.4, crackle: true,
    parts: [
      part('drums', 'drum-lofi', [
        ...lane('X.......x.X..... X.......X.......', 36, 2),
        ...lane('....x.......x...', 38, 2),
        ...lane('x.ox.ox.x.ox.ox.', 42, 2),
      ], 0.85),
      part('bass', 'sub-bass', notes([[0, 45, 6], [10, 43, 4], [16, 41, 6], [26, 40, 4]])),
      part('chords', 'piano', notes([...chord(0, Am7, 14, 0.55), ...chord(16, Fmaj7, 14, 0.55)])),
    ],
  });

  // 8. Classic house
  add({
    title: 'Classic House',
    genre: 'House',
    description: 'Chicago house: stopa na każdą ćwierćnutę, organowe staby i sprężysty bas.',
    bpm: 124, key: 'A moll', bars: 2,
    parts: [
      part('drums', 'drum-909', [
        ...lane('X...X...X...X...', 36, 2),
        ...lane('....x.......x...', 39, 2),
        ...lane('..x...x...x...x.', 46, 2),
        ...lane('xoxoxoxoxoxoxoxo', 42, 2),
      ]),
      part('bass', 'sub-bass', notes([[2, 45, 1], [6, 45, 1], [10, 45, 1], [11, 48, 1], [14, 45, 1], [18, 41, 1], [22, 41, 1], [26, 43, 1], [30, 43, 1]])),
      part('chords', 'organ', notes([...chord(2, Am7, 1), ...chord(7, Am7, 1), ...chord(10, Am7, 2), ...chord(18, Fmaj7, 1), ...chord(23, Fmaj7, 1), ...chord(26, [55, 59, 62, 65], 2)])),
    ],
  });

  // 9. Detroit techno
  add({
    title: 'Detroit Techno',
    genre: 'Techno',
    description: 'Głęboki techno z Detroit: 909, rolling hi-hat i marzycielskie akordy smyczkowe.',
    bpm: 130, key: 'F moll', bars: 2,
    parts: [
      part('drums', 'drum-909', [
        ...lane('X...X...X...X...', 36, 2),
        ...lane('....x.......x...', 39, 2),
        ...lane('xxxxxxxxxxxxxxxx', 42, 2),
        ...lane('..x...x...x...x.', 46, 2),
        ...lane('...o.....o....o.', 37, 2),
      ], 0.9),
      part('bass', 'reese', notes([[0, 29, 3], [6, 29, 2], [10, 32, 3], [16, 27, 3], [22, 27, 2], [26, 31, 3]])),
      part('pad', 'pad', notes([...chord(0, Fm, 16, 0.6), ...chord(16, [51, 55, 58], 16, 0.6)])),
    ],
  });

  // 10. Acid 303
  add({
    title: 'Acid 303',
    genre: 'Techno',
    description: 'Piszcząca linia acid 303 z akcentami na tle klasycznej 909.',
    bpm: 128, key: 'E moll', bars: 2,
    parts: [
      part('drums', 'drum-909', [...lane('X...X...X...X...', 36, 2), ...lane('..x...x...x...x.', 46, 2), ...lane('....x.......x...', 39, 2)]),
      part('bass', 'acid', notes([0, 1, 3, 4, 6, 7, 9, 11, 12, 14, 16, 17, 19, 20, 22, 24, 25, 27, 28, 30].map((s, k) => [s, [40, 40, 52, 43, 40, 47, 45, 52, 40, 43][k % 10], 1, k % 3 === 0 ? 1 : 0.6] as N))),
    ],
  });

  // 11. Jungle / DnB
  add({
    title: 'Jungle Break 172',
    genre: 'Drum & Bass', heavy: true,
    description: 'Połamany break w stylu jungle z ciężkim basem reese.',
    bpm: 172, key: 'D moll', bars: 2,
    parts: [
      part('drums', 'drum-909', [
        ...lane('X.........X..... ..X.......X.....', 36, 2),
        ...lane('....X..o.o..X..o ....X..o.o..X.o.', 38, 2),
        ...lane('x.x.x.x.x.x.x.x.', 42, 2),
      ]),
      part('bass', 'reese', notes([[0, 38, 6, 1], [10, 38, 4], [16, 41, 6], [26, 36, 6]]), 1.1),
      part('pad', 'pad', notes(chord(0, Dm7, 32, 0.45))),
    ],
  });

  // 12. Disco funk
  add({
    title: 'Disco Funk',
    genre: 'Funk',
    description: 'Disco-funk: oktawowy bas, otwarte hi-haty na offbeat i dęte staby.',
    bpm: 118, key: 'G moll', bars: 2,
    parts: [
      part('drums', 'drum-909', [...lane('X...X...X...X...', 36, 2), ...lane('....X.......X...', 38, 2), ...lane('..x...x...x...x.', 46, 2), ...lane('x...x...x...x...', 42, 2)]),
      part('bass', 'sub-bass', notes([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30].map((s, k) => [s, (k % 2 ? 55 : 43) + (s >= 16 ? -2 : 0), 1, 0.85] as N))),
      part('chords', 'brass', notes([...chord(6, [62, 65, 70], 1), ...chord(14, [62, 65, 70], 2), ...chord(22, [60, 63, 67], 1), ...chord(30, [60, 63, 67], 2)])),
    ],
  });

  // 13. Dub one-drop
  add({
    title: 'Dub One Drop',
    genre: 'Dub / Reggae', heavy: true,
    description: 'Reggae one-drop: stopa i rim na trzecią miarę, organowy skank i głęboki sub-bas.',
    bpm: 74, key: 'A moll', bars: 2, swing: 0.15,
    parts: [
      part('drums', 'drum-lofi', [...lane('........X.......', 36, 2), ...lane('........x.......', 37, 2), ...lane('x.x.x.x.x.x.x.x.', 42, 2)]),
      part('bass', 'bass-808', notes([[0, 33, 3], [4, 36, 2], [6, 40, 2], [10, 38, 4], [16, 29, 3], [20, 33, 2], [22, 36, 2], [26, 31, 4]]), 0.9),
      part('chords', 'organ', notes([...chord(4, Am7.slice(0, 3), 1, 0.55), ...chord(12, Am7.slice(0, 3), 1, 0.55), ...chord(20, [53, 57, 60], 1, 0.55), ...chord(28, [55, 59, 62], 1, 0.55)])),
    ],
  });

  return L;
}
