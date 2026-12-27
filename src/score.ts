export type Clef = 'treble' | 'bass' | 'treble8' | 'alto' | 'tenor';
export type Duration = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth' | 'thirtySecond' | 'sixtyFourth';
export type Layout = 'auto' | 'single' | 'pair' | 'satb';
export type Accidental = -2 | -1 | 0 | 1 | 2;

export interface Pitch {
  step: number;
  accidental?: Accidental;
  staffPosition?: number;
}

export interface NoteEvent {
  pitches: Pitch[];
  duration: Duration;
  dotted?: boolean;
  lyric?: string;
  alternateLyrics?: (string | undefined)[];
  uncertain?: boolean;
  tieOut?: boolean;
  fermata?: boolean;
  measureRest?: boolean;
}

export interface Measure {
  events: NoteEvent[];
  page: number;
  key?: string;
  meter?: string;
  section?: string;
  tempo?: number;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  pickup?: boolean;
  absent?: boolean;
  ending?: string;
  sourceY?: number;
  sourceX?: number;
  sourceWidth?: number;
  review?: string;
}

export interface Part {
  name: string;
  clef: Clef;
  measures: Measure[];
}

export interface Score {
  id: string;
  title: string;
  key: string;
  meter: string;
  sourceName?: string;
  pageCount: number;
  parts: Part[];
  updatedAt: number;
  warnings: string[];
  isDemo?: boolean;
  reading?: 'engraved' | 'optical' | 'mixed';
  credits?: string[];
}

export const clefs: Record<Clef, string> = {
  treble: 'Treble', bass: 'Bass', treble8: 'Treble (8 below)', alto: 'Alto', tenor: 'Tenor'
};
export const bottomStep: Record<Clef, number> = {
  treble: 30, bass: 18, treble8: 23, alto: 24, tenor: 22
};
export const durationNames: Record<Duration, string> = {
  whole: 'Whole', half: 'Half', quarter: 'Quarter', eighth: 'Eighth', sixteenth: 'Sixteenth',
  thirtySecond: 'Thirty-second', sixtyFourth: 'Sixty-fourth'
};
const durationUnits: Record<Duration, number> = {
  whole: 64, half: 32, quarter: 16, eighth: 8, sixteenth: 4, thirtySecond: 2, sixtyFourth: 1
};

const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const sharpOrder = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const flatOrder = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
const majorKeys = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const minorKeys = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
export const keys = [...majorKeys, ...minorKeys.map(key => key + 'm')];
export const majorKeyForSignature = (accidentalCount: number) => majorKeys[7 + accidentalCount];
const mod = (n: number, base: number) => ((n % base) + base) % base;

export function measureKeys(score: Score, part: Part) {
  let key = score.key;
  return part.measures.map(measure => key = measure.key ?? key);
}

export function measureMeters(score: Score, part: Part) {
  let meter = score.meter;
  return part.measures.map(measure => meter = measure.meter ?? meter);
}

export function checkMeasureRhythm(measure: Measure, meter: string) {
  if (measure.absent && !measure.events.length || measure.pickup || measure.events.some(event => event.measureRest)) return;
  const count = measureLength(measure);
  if (!count || count !== meterLength(meter)) return 'Check meter, rhythm or pickup';
}

export function meterLength(meter: string) {
  const [beats, denominator] = meter.split('/').map(Number);
  return beats * 64 / denominator;
}

export function measureLength(measure: Measure) {
  return measure.events.reduce((sum, event) => sum + eventLength(event), 0);
}

export function eventLength(event: NoteEvent) {
  return durationUnits[event.duration] * (event.dotted ? 1.5 : 1);
}

export function keyLabel(key: string): string {
  const minor = key.endsWith('m');
  return (minor ? key.slice(0, -1) : key).replace('#', '♯').replace('b', '♭') +
    (minor ? ' minor' : ' major');
}

export function signature(key: string, letter: string): Accidental {
  const minor = key.endsWith('m');
  const index = minor ? minorKeys.indexOf(key.slice(0, -1)) : majorKeys.indexOf(key);
  const count = index - 7;
  if (index < 0) return 0;
  if (count > 0 && sharpOrder.slice(0, count).includes(letter)) return 1;
  if (count < 0 && flatOrder.slice(0, -count).includes(letter)) return -1;
  return 0;
}

export function pitchName(step: number): string {
  return letters[mod(step, 7)] + Math.floor(step / 7);
}

export function numbered(pitch: Pitch, key: string) {
  const tonic = letters.indexOf(key[0]);
  const distance = pitch.step - (28 + Math.max(tonic, 0));
  const expected = signature(key, letters[mod(pitch.step, 7)]);
  const alteration = (pitch.accidental ?? expected) - expected;
  return { degree: mod(distance, 7) + 1, octave: Math.floor(distance / 7), alteration };
}

export function changeClef(part: Part, clef: Clef) {
  part.clef = clef;
  for (const measure of part.measures) {
    for (const event of measure.events) {
      for (const pitch of event.pitches) {
        if (pitch.staffPosition !== undefined) pitch.step = bottomStep[clef] + pitch.staffPosition;
      }
    }
  }
}

export function accidentalText(value: number): string {
  return value < 0 ? '♭'.repeat(-value) : '♯'.repeat(value);
}

export function rhythm(event: NoteEvent) {
  return {
    underlines: Math.max(0, 4 - Math.log2(durationUnits[event.duration])),
    holds: event.pitches.length === 0 ? 0 : event.duration === 'whole' ? 3 : event.duration === 'half' ? 1 : 0,
    restCount: event.pitches.length || event.measureRest ? 1 : event.duration === 'whole' ? 4 : event.duration === 'half' ? 2 : 1
  };
}

export function eventLyrics(event?: NoteEvent) {
  const lyrics = [event?.lyric, ...event?.alternateLyrics ?? []];
  return lyrics.slice(0, lyrics.findLastIndex(Boolean) + 1);
}

export function eventText(event: NoteEvent, key: string): string {
  const { underlines, holds, restCount } = rhythm(event);
  const notes = event.pitches.map(pitch => {
    const { degree, octave, alteration } = numbered(pitch, key);
    return accidentalText(alteration) + degree + (octave > 0 ? '′'.repeat(octave) : ','.repeat(-octave));
  });
  let value = notes.length > 1 ? '[' + notes.join(' ') + ']' : notes[0] ?? '0';
  value += '_'.repeat(underlines);
  if (!notes.length && restCount > 1) value = Array(restCount).fill('0').join(' ');
  if (event.dotted) value += '·';
  if (holds) value += ' –'.repeat(holds);
  if (event.measureRest) value += ' (bar rest)';
  if (event.tieOut) value += '~';
  if (event.fermata) value += ' (fermata)';
  if (event.lyric) value += ' {' + event.lyric + '}';
  event.alternateLyrics?.forEach((lyric, index) => { if (lyric) value += ' {' + (index + 2) + '. ' + lyric + '}'; });
  return value;
}

export function scoreText(score: Score): string {
  return [score.title, ...score.credits ?? [], '1 = ' + keyLabel(score.key) + '  ·  ' + score.meter, '',
    ...score.parts.flatMap(part => {
      const activeKeys = measureKeys(score, part);
      return [
      part.name,
      ...Array.from({ length: Math.ceil(part.measures.length / 4) }, (_, row) =>
        part.measures.slice(row * 4, row * 4 + 4)
          .map((measure, index) => [
            measure.repeatStart ? '|:' : '',
            measure.section ? '[' + measure.section + ']' : '',
            measure.ending ? '[Ending ' + measure.ending + ']' : '',
            measure.pickup ? '[Pickup]' : '',
            measure.tempo ? '[♩ = ' + measure.tempo + ']' : '',
            measure.key ? '[1 = ' + keyLabel(measure.key) + ']' : '',
            measure.meter ? '[' + measure.meter + ']' : '',
            measure.events.map(event => eventText(event, activeKeys[row * 4 + index])).join(' ') || '…',
            measure.repeatEnd ? ':|' : ''
          ].filter(Boolean).join(' '))
          .join('  |  ') + '  |'),
      ''
    ]; })
  ].join('\n').trimEnd() + '\n';
}

export function createDemo(): Score {
  const make = (step: number | null, duration: Duration = 'quarter'): NoteEvent =>
    ({ pitches: step === null ? [] : [{ step }], duration });
  return {
    id: 'morning-warm-up',
    title: 'Morning Warm-up',
    key: 'C',
    meter: '4/4',
    pageCount: 1,
    updatedAt: Date.now(),
    isDemo: true,
    warnings: [],
    parts: [
      { name: 'Soprano', clef: 'treble', measures: [
        { page: 1, events: [make(28), make(29), make(30), make(31)] },
        { page: 1, events: [make(32), make(33), make(34), make(35)] },
        { page: 1, events: [make(35, 'half'), make(32), make(30)] },
        { page: 1, events: [make(29), make(null), make(28, 'half')] }
      ] },
      { name: 'Bass', clef: 'bass', measures: [
        { page: 1, events: [make(21, 'half'), make(23, 'half')] },
        { page: 1, events: [make(24, 'half'), make(25, 'half')] },
        { page: 1, events: [make(26), make(27), make(28, 'half')] },
        { page: 1, events: [make(25, 'half'), make(21, 'half')] }
      ] }
    ]
  };
}
