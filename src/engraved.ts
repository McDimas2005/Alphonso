import type { Drawing, Glyph, PageGeometry } from './pdf-geometry.ts';
import { bottomStep, majorKeyForSignature, pitchName } from './score.ts';
import type { Accidental, Clef, Duration, Layout, Measure, NoteEvent, Part, Pitch } from './score.ts';

interface Staff { top: number; bottom: number; left: number; right: number; space: number; clef: Clef; clefEnd: number }
interface Run { text: string; x: number; y: number; end: number; size: number }
interface PositionedEvent { x: number; y: number; width: number; bar: number; note: NoteEvent }
interface Signature { x: number; symbols: Glyph[]; key: string }
interface TieEdges { incoming?: NoteEvent; outgoing?: NoteEvent }
interface StaffResult { measures: Measure[]; recognized: number; ties: TieEdges }

export interface EngravedReading {
  page: number;
  parts: Part[];
  noteheads: number;
  recognized: number;
  warnings: string[];
  credits?: string[];
  ties: TieEdges[];
}

const symbol = (glyph: Glyph) => glyph.text.length === 1 ? glyph.text.charCodeAt(0) : 0;
const isNoteHead = (glyph: Glyph) => symbol(glyph) >= 0xe0a2 && symbol(glyph) <= 0xe0a4;
const isRest = (glyph: Glyph) => symbol(glyph) >= 0xe4e3 && symbol(glyph) <= 0xe4e9;
const accidental = (glyph: Glyph) => {
  const values: Accidental[] = [-1, 0, 1, 2, -2];
  return values[symbol(glyph) - 0xe260] as Accidental | undefined;
};
const isTimeDigit = (glyph: Glyph) => symbol(glyph) >= 0xe080 && symbol(glyph) <= 0xe089;
const center = (glyph: Glyph) => glyph.x + glyph.width / 2;

// Maestro uses legacy character slots, even where the PDF advertises a Unicode mapping.
const maestro = new Map<number, number>([
  [35, 0xe262], [37, 0xe260], [38, 0xe050], [46, 0xe1e7], [63, 0xe062], [86, 0xe052],
  [74, 0xe241], [106, 0xe240], [110, 0xe261], [119, 0xe0a2], [156, 0xe4e5],
  [157, 0xe0a4], [177, 0xe4e6], [199, 0xe0a3]
]);

function normalizeMusicFonts(geometry: PageGeometry): PageGeometry {
  return { ...geometry, glyphs: geometry.glyphs.map(glyph => {
    if (!/^(?:[A-Z]{6}\+)?Maestro$/i.test(glyph.font ?? '') || glyph.code === undefined) return glyph;
    const code = glyph.code;
    const canonical = code >= 48 && code <= 57 ? 0xe080 + code - 48 : maestro.get(code);
    return { ...glyph, text: String.fromCharCode(canonical ?? 0xe000) };
  }) };
}

function position(staff: Staff, y: number) {
  return Math.round((staff.bottom - y) * 2 / staff.space);
}

function staffRows(geometry: PageGeometry): Staff[] {
  const horizontal = geometry.drawings.filter(line => line.kind === 'line' &&
    line.x2 - line.x1 > 12 && line.y2 - line.y1 < .18);
  const clefs = geometry.glyphs.flatMap<{ glyph: Glyph; clef: Clef; fromTop: number }>(glyph => {
    const id = symbol(glyph);
    if (id === 0xe050) return [{ glyph, clef: 'treble' as const, fromTop: 3 }];
    if (id === 0xe052) return [{ glyph, clef: 'treble8' as const, fromTop: 3 }];
    if (id === 0xe062) return [{ glyph, clef: 'bass' as const, fromTop: 1 }];
    if (id === 0xe05c) return [{ glyph, clef: 'alto' as const, fromTop: 2 }];
    return [];
  }).sort((a, b) => a.glyph.y - b.glyph.y || a.glyph.x - b.glyph.x);
  const staves: Staff[] = [];
  for (const { glyph, clef, fromTop } of clefs) {
    const space = glyph.size / 4;
    if (space < 2 || space > 16) continue;
    const top = glyph.y - fromTop * space;
    if (staves.some(staff => Math.abs(staff.top - top) < space)) continue;
    const lines = Array.from({ length: 5 }, (_, row) => horizontal.filter(line =>
      Math.abs(line.y1 - top - row * space) < space * .13));
    if (lines.some(row => !row.length)) continue;
    const first = lines[0].find(line => line.x1 <= glyph.x && line.x2 >= glyph.x) ?? lines[0][0];
    const left = Math.min(...lines[0].map(line => line.x1));
    const right = Math.max(...lines[0].map(line => line.x2));
    if (glyph.x - left > space * 12 || right - left < 9 * space) continue;
    const bottom = lines[4].reduce((best, line) =>
      Math.abs(line.y1 - top - 4 * space) < Math.abs(best - top - 4 * space) ? line.y1 : best, lines[4][0].y1);
    staves.push({ top: first.y1, bottom, left, right, space: (bottom - first.y1) / 4,
      clef, clefEnd: glyph.x + glyph.width });
  }
  return staves.sort((a, b) => a.top - b.top);
}

function groupStaves(staves: Staff[], vertical: Drawing[], layout: Layout) {
  const size = layout === 'satb' ? 4 : layout === 'pair' ? 2 : layout === 'single' ? 1 : 0;
  const groups: Staff[][] = [];
  for (const [index, staff] of staves.entries()) {
    const previous = staves[index - 1];
    const linked = previous && vertical.some(line =>
      Math.abs(line.x1 - staff.left) < staff.space * 1.4 &&
      line.y1 <= previous.top + previous.space * .5 && line.y2 >= staff.top - staff.space * .5);
    if (!previous || (size ? index % size === 0 : !linked)) groups.push([]);
    groups.at(-1)!.push(staff);
  }
  return groups;
}

function barlines(staves: Staff[], vertical: Drawing[], symbols: Glyph[][]) {
  const first = staves[0];
  const segments = vertical.filter(line =>
    staves.some(staff => Math.abs(line.y1 - staff.top) < staff.space * .24) &&
    staves.some(staff => Math.abs(line.y2 - staff.bottom) < staff.space * .24));
  const candidates = segments.filter(line =>
    line.x1 > first.left + first.space * 3 &&
    line.x1 < first.right - first.space * .65 &&
    line.y1 <= first.top + first.space * .23 &&
    line.y2 >= first.bottom - first.space * .23);
  const ends = candidates.filter(line => staves.every(staff =>
    segments.some(other => Math.abs(other.x1 - line.x1) < staff.space * .24 &&
      other.y1 <= staff.top + staff.space * .23 && other.y2 >= staff.bottom - staff.space * .23)))
    .map(line => line.x1).sort((a, b) => a - b);
  const merged = ends.filter((x, index) => index === 0 || x - ends[index - 1] > first.space * .9);
  const onsets = symbols.flat().filter(glyph => (isNoteHead(glyph) || isRest(glyph)) &&
    glyph.x >= first.clefEnd).map(glyph => glyph.x);
  if (!onsets.length) return [first.left, ...merged, first.right];
  const firstNote = Math.min(...onsets);
  const lastNote = Math.max(...onsets);
  const start = merged.findLast(x => x < firstNote) ?? first.left;
  return [start, ...merged.filter(x => x >= firstNote && x <= lastNote), first.right];
}

function staffSymbols(glyphs: Glyph[], staff: Staff, staves: Staff[]) {
  const index = staves.indexOf(staff);
  const previous = staves[index - 1];
  const next = staves[index + 1];
  const top = Math.max(staff.top - staff.space * 3.2,
    previous ? (previous.bottom + staff.top) / 2 : 0);
  const bottom = Math.min(staff.bottom + staff.space * 3.2,
    next ? (next.top + staff.bottom) / 2 : Infinity);
  return glyphs.filter(glyph => glyph.x >= staff.left - .5 && glyph.x <= staff.right + .5 &&
    glyph.y >= top && glyph.y < bottom);
}

function textRuns(glyphs: Glyph[]): Run[] {
  const groups = new Map<number, Glyph[]>();
  for (const glyph of glyphs) {
    if (symbol(glyph) >= 0xe000 && symbol(glyph) <= 0xf8ff) continue;
    const group = groups.get(glyph.run) ?? [];
    group.push(glyph);
    groups.set(glyph.run, group);
  }
  return [...groups.values()].flatMap(group => {
    const first = group[0];
    const text = group.map(glyph => glyph.text.replace(/[\t\r\n]+/g, ' ')).join('').trim();
    if (!text || group.some(glyph => Math.abs(glyph.y - first.y) > 1)) return [];
    return [{ text, x: first.x, end: group.at(-1)!.x + group.at(-1)!.width, y: first.y, size: first.size }];
  });
}

function scoreCredits(text: Run[], top: number, space: number) {
  const header = text.filter(run => run.y < top - space * 4);
  const label = header.find(run => /^(?:(?:vocal|choral)\s+)?(?:arrang(?:ed|ement)|music\s+by|composer)/i.test(run.text));
  if (!label) return;
  return [label.text, ...header.filter(run => run.y > label.y && run.y < label.y + label.size * 4 &&
    Math.abs(run.x - label.x) < space && run.text !== label.text)
    .sort((a, b) => a.y - b.y).map(run => run.text)].slice(0, 4);
}

function musicSignature(marks: Glyph[], staff: Staff): Signature | undefined {
  if (!marks.length || marks.length > 7) return;
  const value = accidental(marks[0]);
  if (value !== -1 && value !== 0 && value !== 1) return;
  const order = value < 0 ? 'BEADGCF' : 'FCGDAEB';
  if (marks.some((mark, index) => accidental(mark) !== value ||
      (value !== 0 && pitchName(bottomStep[staff.clef] + position(staff, mark.y))[0] !== order[index]))) return;
  const key = majorKeyForSignature(value * marks.length);
  if (key) return { x: marks[0].x, key, symbols: marks };
}

function signatures(symbols: Glyph[], staff: Staff, bars: number[]) {
  const marks = symbols.filter(glyph => accidental(glyph) !== undefined).sort((a, b) => a.x - b.x);
  const firstNote = Math.min(...symbols.filter(g => isNoteHead(g) || isRest(g)).map(g => g.x));
  const timeX = Math.min(...symbols.filter(isTimeDigit).map(g => g.x));
  const header = marks.filter(mark => mark.x >= staff.clefEnd - staff.space * .12 &&
    mark.x < Math.min(firstNote, timeX, staff.clefEnd + staff.space * 6.8) &&
    (timeX < firstNote || firstNote - mark.x > staff.space * 1.8));
  const initial = musicSignature(header, staff);
  const changes: Signature[] = [];
  for (const boundary of bars.slice(1, -1)) {
    for (const after of [true, false]) {
      const nearby = marks.filter(mark =>
        (after ? mark.x - boundary : boundary - mark.x) > 0 &&
        Math.abs(mark.x - boundary) < staff.space * 5 &&
        !header.includes(mark));
      if (nearby.length < 2) continue;
      const group = musicSignature(nearby, staff);
      if (group) changes.push(group);
    }
  }
  return { initial, changes };
}

function meterChanges(symbols: Glyph[], staff: Staff, bars: number[]) {
  const meters = new Map<number, string>();
  for (const [bar, boundary] of bars.slice(0, -1).entries()) {
    const left = bar === 0 ? staff.clefEnd : boundary;
    const timeSymbols = symbols.filter(glyph =>
      glyph.x >= left - staff.space * .1 && glyph.x <= left + staff.space * 9 &&
      glyph.x < bars[bar + 1] && (isTimeDigit(glyph) || [0xe08a, 0xe08b].includes(symbol(glyph))));
    const common = timeSymbols.find(glyph => !isTimeDigit(glyph));
    if (common) {
      meters.set(bar, symbol(common) === 0xe08a ? '4/4' : '2/2');
      continue;
    }
    const rows = [staff.top + staff.space, staff.top + staff.space * 3].map(y =>
      timeSymbols.filter(glyph => Math.abs(glyph.y - y) < staff.space * .65)
        .sort((a, b) => a.x - b.x).map(glyph => String(symbol(glyph) - 0xe080)).join(''));
    if (rows[0] && ['1', '2', '4', '8', '16', '32', '64'].includes(rows[1])) meters.set(bar, rows.join('/'));
  }
  return meters;
}

function beamAt(beam: Drawing, x: number) {
  const intersections: number[] = [];
  for (const [index, a] of beam.points.entries()) {
    const b = beam.points[(index + 1) % beam.points.length];
    const dx = b.x - a.x;
    if (Math.abs(dx) < .05 || x < Math.min(a.x, b.x) - .1 || x > Math.max(a.x, b.x) + .1) continue;
    intersections.push(a.y + (b.y - a.y) * (x - a.x) / dx);
  }
  if (intersections.length < 2) return;
  return (Math.min(...intersections) + Math.max(...intersections)) / 2;
}

function noteDuration(glyph: Glyph, staff: Staff, stems: Drawing[], beams: Drawing[], flags: Glyph[]): Duration {
  if (symbol(glyph) === 0xe0a2) return 'whole';
  if (symbol(glyph) === 0xe0a3) return 'half';
  const { space } = staff;
  const candidates = stems.flatMap(stem => {
    const up = Math.abs(stem.x1 - glyph.x - glyph.width) <= space * .34;
    const down = Math.abs(stem.x1 - glyph.x) <= space * .28;
    if (!up && !down) return [];
    const distance = up ? Math.abs(stem.y2 - glyph.y) : Math.abs(stem.y1 - glyph.y);
    if (distance > space * .65) return [];
    return [{ stem, up, distance }];
  }).sort((a, b) => a.distance - b.distance);
  const choice = candidates[0];
  if (!choice) return 'quarter';
  const { stem, up } = choice;
  const tip = up ? stem.y1 : stem.y2;
  const flag = flags.find(g => Math.abs(g.x - stem.x1) < space * .45 &&
    Math.abs(g.y - tip) < space * .75);
  const attached = beams.map(beam => beamAt(beam, stem.x1)).filter((y): y is number =>
    y !== undefined && Math.abs(y - tip) < space * 2.3 &&
    (up ? y - tip : tip - y) > -space * .6);
  const depth = attached.some(y => Math.abs(y - tip) < space * .5) ? attached.length : 0;
  const lengths: Duration[] = ['quarter', 'eighth', 'sixteenth', 'thirtySecond', 'sixtyFourth'];
  return lengths[Math.min(4, Math.max(depth, flag ? Math.floor((symbol(flag) - 0xe240) / 2) + 1 : 0))];
}

function attachAuxiliaries(
  events: PositionedEvent[], symbols: Glyph[], text: Run[], staff: Staff,
  nextStaff: Staff | undefined, drawings: Drawing[],
) {
  const { space } = staff;
  for (const glyph of symbols) {
    const id = symbol(glyph);
    if (id !== 0xe1e7 && (id < 0xe4c0 || id > 0xe4c7)) continue;
    const candidates = events.filter(event => id === 0xe1e7
      ? glyph.x > event.x && glyph.x - event.x - event.width < space * .92 && Math.abs(glyph.y - event.y) < space * .72
      : Math.abs(center(glyph) - event.x - event.width / 2) < space * 1.25 && Math.abs(glyph.y - event.y) < space * 5);
    const nearest = candidates.sort((a, b) => Math.abs(center(glyph) - a.x - a.width / 2) -
      Math.abs(center(glyph) - b.x - b.width / 2))[0];
    if (nearest) {
      if (id === 0xe1e7) nearest.note.dotted = true;
      else nearest.note.fermata = true;
    }
  }

  const lyricsBottom = Math.min(staff.bottom + space * 7.5, nextStaff ? nextStaff.top - space * .9 : Infinity);
  const lyrics = text.filter(run => run.x > staff.left + space * 3 && run.x < staff.right &&
    run.y >= staff.bottom + space * 1.15 && run.y < lyricsBottom &&
    /[\p{L}]/u.test(run.text)).sort((a, b) => a.y - b.y);
  const lines: Run[][] = [];
  for (const lyric of lyrics) {
    if (!lines.length || lyric.y - lines.at(-1)![0].y > space * .55) lines.push([]);
    lines.at(-1)!.push(lyric);
  }
  for (const [verse, line] of lines.entries()) {
    line.sort((a, b) => a.x - b.x);
    let last = -1;
    for (const [index, lyric] of line.entries()) {
      const x = (lyric.x + lyric.end) / 2;
      const nearest = events.map((event, n) => ({ event, n, distance: Math.abs(x - event.x - event.width / 2) }))
        .filter(candidate => candidate.n > last && candidate.event.note.pitches.length &&
          candidate.distance < space * 2.65).sort((a, b) => a.distance - b.distance)[0];
      if (!nearest) continue;
      const following = line[index + 1];
      const hasDash = drawings.some(dash => dash.kind === 'line' &&
        dash.x1 >= lyric.end - space * .15 && dash.x1 < Math.min(following?.x ?? lyric.end + space * 3, lyric.end + space * 4) &&
        dash.y2 - dash.y1 < space * .1 && dash.x2 - dash.x1 >= space * .3 &&
        dash.x2 - dash.x1 < space * .9 && Math.abs(dash.y1 - lyric.y + lyric.size * .24) < space * .38);
      const syllable = lyric.text + (hasDash && !lyric.text.endsWith('-') ? '-' : '');
      if (verse === 0) nearest.event.note.lyric = syllable;
      else (nearest.event.note.alternateLyrics ??= [])[verse - 1] = syllable;
      last = nearest.n;
    }
  }

  for (const [index, event] of events.entries()) {
    const next = events[index + 1];
    if (!event.note.pitches.length || !next?.note.pitches.some(pitch =>
      event.note.pitches.some(previous => previous.step === pitch.step))) continue;
    const near = drawings.some(curve => curve.kind === 'curve' && curve.x2 - curve.x1 > space * 1.2 &&
      curve.y2 - curve.y1 < space * 1.95 &&
      Math.abs(curve.x1 - event.x - event.width * .65) < space * 1.15 &&
      Math.abs(curve.x2 - next.x - next.width * .35) < space * 1.35 &&
      Math.abs((curve.y1 + curve.y2) / 2 - event.y) < space * 2.15);
    if (near) connectTie(event.note, next.note);
  }
}

function tieEdges(events: PositionedEvent[], staff: Staff, drawings: Drawing[]): TieEdges {
  const { space } = staff;
  const first = events[0];
  const last = events.at(-1);
  const nearbyCurves = (event: PositionedEvent) => drawings.filter(curve =>
    curve.kind === 'curve' && curve.x2 - curve.x1 > space * 1.1 &&
    curve.y2 - curve.y1 < space * 1.9 &&
    Math.abs((curve.y1 + curve.y2) / 2 - event.y) < space * 2.1);
  const incoming = first?.note.pitches.length && nearbyCurves(first).some(curve =>
    curve.x1 < first.x - space * 1.1 && Math.abs(curve.x2 - first.x) < space * 1.15)
    ? first.note : undefined;
  const outgoing = last?.note.pitches.length && nearbyCurves(last).some(curve =>
    Math.abs(curve.x1 - last.x - last.width / 2) < space * 1.25 &&
    curve.x2 >= staff.right - space * .8 && last.x < curve.x2 - space * 1.15)
    ? last.note : undefined;
  return { incoming, outgoing };
}

export function connectTie(outgoing: NoteEvent | undefined, incoming: NoteEvent | undefined) {
  if (!outgoing || !incoming) return;
  for (const pitch of outgoing.pitches) {
    const next = incoming.pitches.find(candidate => pitch.step === candidate.step &&
      (pitch.accidental === undefined || candidate.accidental === undefined || pitch.accidental === candidate.accidental));
    if (!next) continue;
    next.accidental ??= pitch.accidental;
    outgoing.tieOut = true;
  }
}

function readStaff(
  staff: Staff, nextStaff: Staff | undefined, symbols: Glyph[], text: Run[], geometry: PageGeometry, vertical: Drawing[],
  bars: number[], page: number, keyByBar: Map<number, string>, meters: Map<number, string>,
  ignoredAccidentals: Glyph[],
): StaffResult {
  const { space } = staff;
  const visible = symbols.filter(glyph => (isNoteHead(glyph) || isRest(glyph)) && glyph.x > staff.clefEnd - space * .25)
    .sort((a, b) => a.x - b.x);
  const beams = geometry.drawings.filter(path => path.kind === 'polygon' && path.points.length >= 4 &&
    path.points.length <= 5 && path.x2 - path.x1 > space * 1.05 && path.y2 - path.y1 >= space * .2 &&
    path.y2 - path.y1 < space * 2.5 && path.y1 > staff.top - space * 6 && path.y2 < staff.bottom + space * 6);
  const stems = vertical.filter(line => line.y2 - line.y1 > space * 1.4 && line.y2 - line.y1 < space * 7);
  const flags = symbols.filter(glyph => symbol(glyph) >= 0xe240 && symbol(glyph) <= 0xe247);
  const marks = symbols.filter(glyph => accidental(glyph) !== undefined && !ignoredAccidentals.includes(glyph));
  const measures = bars.slice(0, -1).map((_, bar): Measure => ({
    events: [], page, sourceY: staff.top, sourceX: bars[bar], sourceWidth: bars[bar + 1] - bars[bar],
    key: keyByBar.get(bar), meter: meters.get(bar)
  }));
  const events: PositionedEvent[] = [];
  const accidentalState = measures.map(() => new Map<number, Accidental>());
  const restLengths: Duration[] = ['whole', 'half', 'quarter', 'eighth', 'sixteenth', 'thirtySecond', 'sixtyFourth'];
  for (const glyph of visible) {
    const boundary = bars.findIndex(x => x > glyph.x + space * .06);
    const bar = boundary < 1 ? measures.length - 1 : boundary - 1;
    if (isRest(glyph)) {
      events.push({ x: glyph.x, y: glyph.y, width: glyph.width, bar,
        note: { pitches: [], duration: restLengths[symbol(glyph) - 0xe4e3] } });
      continue;
    }
    const step = bottomStep[staff.clef] + position(staff, glyph.y);
    const nearbyAccidental = marks.filter(mark => glyph.x - mark.x > .1 &&
      glyph.x - mark.x - mark.width < space * 1.35 && Math.abs(mark.y - glyph.y) < space * .42)
      .sort((a, b) => b.x - a.x)[0];
    if (nearbyAccidental) accidentalState[bar].set(step, accidental(nearbyAccidental)!);
    const pitch: Pitch = { step, accidental: accidentalState[bar].get(step) };
    const duration = noteDuration(glyph, staff, stems, beams, flags);
    const previous = events.at(-1);
    if (previous?.bar === bar && previous.note.pitches.length && Math.abs(previous.x - glyph.x) < space * .46) {
      if (previous.note.duration !== duration) previous.note.uncertain = true;
      if (!previous.note.pitches.some(other => other.step === pitch.step)) previous.note.pitches.push(pitch);
    } else {
      events.push({ x: glyph.x, y: glyph.y, width: glyph.width, bar,
        note: { pitches: [pitch], duration } });
    }
  }
  attachAuxiliaries(events, symbols, text, staff, nextStaff, geometry.drawings);
  for (const event of events) measures[event.bar].events.push(event.note);
  for (const [bar, measure] of measures.entries()) {
    const only = measure.events.length === 1 ? measure.events[0] : undefined;
    if (only && !only.pitches.length && only.duration === 'whole') only.measureRest = true;
    const repeatDots = symbols.filter(glyph => symbol(glyph) === 0xe044);
    if (repeatDots.some(glyph => glyph.x > bars[bar] && glyph.x - bars[bar] < space * 1.8)) measure.repeatStart = true;
    if (repeatDots.some(glyph => bars[bar + 1] - glyph.x > 0 && bars[bar + 1] - glyph.x < space * 1.8)) measure.repeatEnd = true;
  }
  return { measures, ties: tieEdges(events, staff, geometry.drawings),
    recognized: events.reduce((total, event) => total + event.note.pitches.length, 0) };
}

export function readEngraving(geometry: PageGeometry, page: number, layout: Layout): EngravedReading | undefined {
  geometry = normalizeMusicFonts(geometry);
  const noteheads = geometry.glyphs.filter(isNoteHead).length;
  if (!noteheads && !geometry.glyphs.some(isRest)) return;
  const staves = staffRows(geometry);
  if (!staves.length) return;
  const vertical = geometry.drawings.filter(line => line.kind === 'line' &&
    line.x2 - line.x1 < .18 && line.y2 - line.y1 > 6);
  const groups = groupStaves(staves, vertical, layout);
  const text = textRuns(geometry.glyphs);
  const partCount = Math.max(...groups.map(group => group.length));
  const piano = (group: Staff[]) => {
    if (group.length < 2) return false;
    const [upper, lower] = group.slice(-2);
    return upper.clef === 'treble' && lower.clef === 'bass' && vertical.some(line =>
      line.x1 > upper.clefEnd && line.y1 <= upper.top + upper.space * .2 &&
      line.y2 >= lower.bottom - lower.space * .2);
  };
  const choirAndPiano = layout === 'auto' && partCount === 6 && groups
    .filter(group => group.length === partCount).every(piano);
  const canMap = (group: Staff[]) => choirAndPiano && group.length === 2 && piano(group);
  const labels = choirAndPiano ? ['Soprano', 'Alto', 'Tenor', 'Bass', 'Piano RH', 'Piano LH'] :
    partCount === 4 ? ['Soprano', 'Alto', 'Tenor', 'Bass'] :
    partCount === 2 ? ['Upper staff', 'Lower staff'] : [];
  const parts: Part[] = [];
  const ties: TieEdges[] = [];
  let recognized = 0;
  for (const group of groups) {
    const symbols = group.map(staff => staffSymbols(geometry.glyphs, staff, staves));
    const bars = barlines(group, vertical, symbols);
    const signaturesByStaff = group.map((staff, index) => signatures(symbols[index], staff, bars));
    const initial = signaturesByStaff[0].initial?.key ?? 'C';
    const keys = new Map<number, string>([[0, initial]]);
    const confirmed = signaturesByStaff[0].changes.filter(change =>
      group.length === 1 || signaturesByStaff.slice(1).some(staff => staff.changes.some(other =>
        Math.abs(other.x - change.x) < group[0].space * .5 && other.key === change.key)));
    for (const change of confirmed) {
      const bar = bars.slice(1, -1).findIndex(x => Math.abs(x - change.x) < group[0].space * 5);
      if (bar >= 0) keys.set(bar + 1, change.key);
    }
    const meters = meterChanges(symbols[0], group[0], bars);
    const sectionStaff = group[0];
    const above = text.filter(run => run.x > sectionStaff.left &&
      run.y > sectionStaff.top - sectionStaff.space * 5.1 && run.y < sectionStaff.top - sectionStaff.space * .85);
    const sectionByBar = new Map<number, string>();
    for (const heading of above.filter(run => /^\p{Lu}[\p{L}][\p{L}\d\s.'’-]+$/u.test(run.text))) {
      const index = bars.slice(0, -1).findLastIndex(boundary => boundary <= heading.x);
      if (index >= 0) sectionByBar.set(index, heading.text);
    }
    const endingByBar = new Map<number, string>();
    for (const ending of text.filter(run => /^\d+(?:\s*,\s*\d+)*\.$/.test(run.text) &&
      run.y > sectionStaff.top - sectionStaff.space * 12 &&
      run.y < sectionStaff.top - sectionStaff.space * 2)) {
      const bracket = geometry.drawings.find(line => line.kind === 'line' &&
        line.x1 <= ending.x && ending.x - line.x1 < sectionStaff.space * 1.2 &&
        line.x2 - line.x1 > sectionStaff.space * 2 && line.y2 - line.y1 < sectionStaff.space * .12 &&
        ending.y - line.y1 > 0 && ending.y - line.y1 < sectionStaff.space * 2.5);
      if (!bracket) continue;
      const index = bars.slice(0, -1).findIndex(boundary => Math.abs(boundary - bracket.x1) < sectionStaff.space * 1.6);
      if (index >= 0) endingByBar.set(index, ending.text.slice(0, -1));
    }
    const tempoByBar = new Map<number, number>();
    for (const glyph of geometry.glyphs.filter(g => symbol(g) === 0xeca5 &&
      g.y < sectionStaff.top && g.y > sectionStaff.top - sectionStaff.space * 6)) {
      const value = above.find(run => run.x > glyph.x && run.x - glyph.x < sectionStaff.space * 7 &&
        Math.abs(run.y - glyph.y) < sectionStaff.space * 1.3 && /^\s*=\s*\d+/.test(run.text));
      const index = bars.slice(0, -1).findLastIndex(boundary => boundary <= glyph.x);
      const tempo = value?.text.match(/\d+/)?.[0];
      if (index >= 0 && tempo) tempoByBar.set(index, Number(tempo));
    }

    const offset = canMap(group) ? partCount - group.length : 0;
    if (offset) {
      const clefs: Clef[] = ['treble', 'treble', 'treble8', 'bass'];
      for (let index = 0; index < offset; index++) {
        parts[index] ??= { name: labels[index], clef: clefs[index], measures: [] };
        for (const [bar, start] of bars.slice(0, -1).entries()) {
          parts[index].measures.push({ events: [], absent: true, page, sourceX: start,
            sourceY: group[0].top, sourceWidth: bars[bar + 1] - start, key: keys.get(bar), meter: meters.get(bar) });
        }
        if (ties[index]) ties[index].outgoing = undefined;
      }
    }
    group.forEach((staff, index) => {
      const signature = signaturesByStaff[index];
      const suppressed = signature.changes.filter(change => confirmed.some(found =>
        Math.abs(found.x - change.x) < staff.space * .5 && found.key === change.key)).flatMap(change => change.symbols);
      const result = readStaff(staff, staves[staves.indexOf(staff) + 1], symbols[index], text, geometry, vertical, bars, page, keys, meters,
        [...signature.initial?.symbols ?? [], ...suppressed]);
      recognized += result.recognized;
      const part = index + offset;
      connectTie(ties[part]?.outgoing, result.ties.incoming);
      ties[part] = { incoming: parts[part]?.measures.length ? ties[part]?.incoming : result.ties.incoming,
        outgoing: result.ties.outgoing };
      result.measures.forEach((measure, bar) => {
        measure.section = sectionByBar.get(bar);
        measure.ending = endingByBar.get(bar);
        measure.tempo = tempoByBar.get(bar);
      });
      parts[part] ??= { name: labels[part] ?? (partCount === 1 ? 'Melody' : 'Staff ' + (part + 1)),
        clef: staff.clef, measures: [] };
      parts[part].measures.push(...result.measures);
    });
  }
  if (recognized < noteheads * .72) return;
  const warnings = [];
  if (noteheads !== recognized) warnings.push('Page ' + page + ' has ' + (noteheads - recognized) +
    ' notehead(s) that could not be assigned to a staff. Compare this page with the original.');
  if (groups.some(group => group.length !== partCount && !canMap(group))) {
    warnings.push('Page ' + page + ' has changing staff counts. Check voice assignments.');
  }
  const credits = page === 1 ? scoreCredits(text, staves[0].top, staves[0].space) : undefined;
  return { page, parts, recognized, noteheads, warnings, credits, ties };
}
