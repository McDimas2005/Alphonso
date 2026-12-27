import assert from 'node:assert/strict';
import test from 'node:test';
import { connectTie, readEngraving } from '../src/engraved.ts';
import type { NoteEvent } from '../src/score.ts';
import { readGeometry } from '../src/pdf-geometry.ts';
import type { Drawing, Glyph } from '../src/pdf-geometry.ts';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

function choirFixture() {
  const glyphs: Glyph[] = [];
  const drawings: Drawing[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    drawings.push({ x1, y1, x2, y2, points: [{ x: x1, y: y1 }, { x: x2, y: y2 }], kind: 'line' });
  const glyph = (text: string | number, x: number, y: number, size = 20, width = 6) =>
    glyphs.push({ text: typeof text === 'number' ? String.fromCharCode(text) : text,
      x, y, size, width, run: glyphs.length });
  const staves = [[55, 0xe050, 3], [108, 0xe050, 3], [168, 0xe052, 3], [222, 0xe062, 1]];
  line(40, 55, 40, 242);
  for (const [index, [top, clef, clefLine]] of staves.entries()) {
    for (let step = 0; step <= 4; step++) line(40, top + step * 5, 245, top + step * 5);
    for (const x of [115, 190, 245]) line(x, top, x, top + 20);
    glyph(clef, 43, top + clefLine * 5, 20, 13);
    glyph(0xe084, 62, top + 5);
    glyph(0xe084, 62, top + 15);
    glyph(0xe044, 117, top + 7.5, 20, 2);
    glyph(0xe044, 117, top + 12.5, 20, 2);
    glyph(0xe044, 183, top + 7.5, 20, 2);
    glyph(0xe044, 183, top + 12.5, 20, 2);
    // A two-sharp signature is printed after the second barline in every voice.
    glyph(0xe262, 193, top + (index < 3 ? 0 : 5), 20, 4);
    glyph(0xe262, 198, top + (index < 3 ? 7.5 : 12.5), 20, 4);
    glyph(0xe0a3, 217, top + 12.5);
    glyph(0xe4e3, 152, top + 5);
    if (index !== 0) {
      glyph(0xe4e3, 94, top + 5);
      continue;
    }
    glyph(0xe0a4, 77, top + 10);
    glyph(0xe0a4, 95, top + 10);
    glyph('Lu-', 73, top + 31, 11, 12);
    glyph('na', 94, top + 31, 11, 9);
    glyph('Su-', 73, top + 42, 11, 12);
    glyph('na', 94, top + 42, 11, 9);
    line(77.3, top + 10.5, 77.3, top + 25);
    line(95.3, top + 10.5, 95.3, top + 25);
    drawings.push({ kind: 'polygon', x1: 77, x2: 96, y1: top + 24, y2: top + 26.4,
      points: [{ x: 77, y: top + 24 }, { x: 96, y: top + 24 }, { x: 96, y: top + 26.4 },
        { x: 77, y: top + 26.4 }, { x: 77, y: top + 24 }] });
    drawings.push({ kind: 'curve', x1: 81, x2: 97, y1: top + 4, y2: top + 8,
      points: [{ x: 81, y: top + 8 }, { x: 85, y: top + 4 }, { x: 90, y: top + 4 }, { x: 97, y: top + 8 }] });
  }
  return { glyphs, drawings };
}

test('embedded notation keeps choir voices, beams, lyrics, rests, ties, repeats and key changes', () => {
  const result = readEngraving(choirFixture(), 1, 'auto');
  assert.ok(result);
  assert.equal(result.recognized, result.noteheads);
  assert.deepEqual(result.parts.map(part => [part.name, part.clef]), [
    ['Soprano', 'treble'], ['Alto', 'treble'], ['Tenor', 'treble8'], ['Bass', 'bass']]);
  const [first, second, third] = result.parts[0].measures;
  assert.equal(first.meter, '4/4');
  assert.deepEqual(first.events.map(note => [note.duration, note.lyric]), [['eighth', 'Lu-'], ['eighth', 'na']]);
  assert.deepEqual(first.events.map(note => note.alternateLyrics), [['Su-'], ['na']]);
  assert.equal(first.events[0].tieOut, true);
  assert.equal(second.events[0].measureRest, true);
  assert.equal(second.repeatStart, true);
  assert.equal(second.repeatEnd, true);
  assert.equal(third.key, 'D');
  assert.equal(third.events[0].duration, 'half');
});

test('legacy music glyphs and a piano-only opening retain their proper parts', () => {
  const drawings: Drawing[] = [];
  const glyphs: Glyph[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    drawings.push({ x1, y1, x2, y2, points: [{ x: x1, y: y1 }, { x: x2, y: y2 }], kind: 'line' });
  const music = (text: string, code: number, x: number, y: number) =>
    glyphs.push({ x, y, text, code, font: 'ABCDEF+Maestro', size: 20, width: 6, run: glyphs.length });
  const system = (rows: [number, 'treble' | 'treble8' | 'bass'][]) => {
    const first = rows[0][0];
    const grandTop = rows.at(-2)![0];
    const bottom = rows.at(-1)![0] + 20;
    line(40, first, 40, bottom);
    for (const x of [120, 240]) line(x, grandTop, x, bottom);
    for (const [top, clef] of rows) {
      for (let step = 0; step < 5; step++) line(40, top + step * 5, 240, top + step * 5);
      if (top < grandTop) for (const x of [120, 240]) line(x, top, x, top + 20);
      music(clef === 'treble' ? '%' : clef === 'treble8' ? 'Υ' : '>', clef === 'treble' ? 38 :
        clef === 'treble8' ? 86 : 63, 43, top + (clef === 'bass' ? 5 : 15));
      if (top === 45) {
        music('1', 50, 56, top + 5);
        music('3', 52, 56, top + 15);
      }
      music('œ', 157, 88, top + 10);
      music('˙', 199, 170, top + 10);
      // A different font can use the same legacy code for ordinary lyrics.
      glyphs.push({ x: 84, y: top + 29, text: 'La', code: 157, font: 'Serif', size: 10, width: 12, run: glyphs.length });
    }
  };
  system([[45, 'treble'], [95, 'bass']]);
  system([[180, 'treble'], [227, 'treble'], [274, 'treble8'], [321, 'bass'], [368, 'treble'], [415, 'bass']]);
  const reading = readEngraving({ drawings, glyphs }, 1, 'auto');
  assert.ok(reading);
  assert.equal(reading.recognized, 16);
  assert.deepEqual(reading.parts.map(part => part.name), ['Soprano', 'Alto', 'Tenor', 'Bass', 'Piano RH', 'Piano LH']);
  assert.ok(reading.parts.slice(0, 4).every(part => part.measures[0].absent && part.measures.length === 4));
  assert.equal(reading.parts[0].measures[0].meter, '2/4');
  assert.equal(reading.parts[0].measures[2].events[0].lyric, 'La');
  assert.equal(reading.parts[5].measures[1].events[0].duration, 'half');
});

test('PDF text moves and glyph advances are applied in reading coordinates', () => {
  const parsed = readGeometry({
    fnArray: [OPS.save, OPS.transform, OPS.beginText, OPS.setFont, OPS.setTextMatrix,
      OPS.moveText, OPS.showText, OPS.moveText, OPS.showText, OPS.restore],
    argsArray: [null, [.2, 0, 0, -.2, 0, 840], null, ['music', 100],
      [[1, 0, 0, -1, 0, 0]], [50, -200],
      [[{ unicode: 'x', width: 500 }, -100, { unicode: 'y', width: 500 }]],
      [100, 0], [[{ unicode: 'z', width: 500 }]], null]
  }, [1, 0, 0, -1, 0, 840]);
  assert.deepEqual(parsed.glyphs.map(glyph => [glyph.text, glyph.x, glyph.y, glyph.size]), [
    ['x', 10, 40, 20], ['y', 22, 40, 20], ['z', 30, 40, 20]
  ]);
});

test('a tie across systems carries a printed accidental onto the continuation', () => {
  const previous: NoteEvent = { duration: 'quarter', pitches: [{ step: 30, accidental: -1 }] };
  const next: NoteEvent = { duration: 'quarter', pitches: [{ step: 30 }] };
  connectTie(previous, next);
  assert.equal(previous.tieOut, true);
  assert.equal(next.pitches[0].accidental, -1);
});
