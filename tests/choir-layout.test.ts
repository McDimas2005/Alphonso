import assert from 'node:assert/strict';
import test from 'node:test';
import { alignChoir, choirLayoutIssue, choirSystems, choirTokens } from '../src/choir-layout.ts';
import { createDemo } from '../src/score.ts';
import type { Duration, Measure, NoteEvent } from '../src/score.ts';

const note = (duration: Duration, options: Partial<NoteEvent> = {}): NoteEvent =>
  ({ pitches: [{ step: 28 }], duration, ...options });
const bar = (events: NoteEvent[], properties: Partial<Measure> = {}): Measure =>
  ({ page: 1, events, ...properties });

test('coincident onsets share columns across voices and sustain dots occupy later beats', () => {
  const score = createDemo();
  score.parts[0].measures = [
    bar([note('quarter', { dotted: true, lyric: 'Soft' }), note('eighth', { lyric: 'ly' }), note('half')]),
    bar([note('whole')], { key: 'D', section: 'Next' })
  ];
  score.parts[1].measures = [
    bar([note('eighth', { pitches: [] }), note('quarter'), note('eighth', { lyric: 'ly' }), note('half')]),
    bar([note('whole')], { key: 'D', section: 'Next' })
  ];
  const bars = alignChoir(score);
  assert.deepEqual(bars[0].voices.map(tokens => tokens.map(token => [token.tick, token.kind])), [
    [[0, 'note'], [16, 'extend'], [24, 'note'], [32, 'note'], [48, 'extend']],
    [[0, 'rest'], [8, 'note'], [24, 'note'], [32, 'note'], [48, 'extend']]
  ]);
  const systems = choirSystems(bars, 620, lyric => 7 * lyric.length);
  assert.equal(systems.length, 2);
  const first = systems[0][0];
  const lyrics = first.bar.voices.map(voice => voice.find(token => token.lyric === 'ly')!);
  assert.equal(first.columns.get(lyrics[0].tick), first.columns.get(lyrics[1].tick));
  assert.ok(first.columns.get(24)! > first.columns.get(16)!);
  assert.equal(systems[1][0].bar.key, 'D');
  assert.match(systems[1][0].bar.label, /Next.*D major/);
});

test('full-measure rests respect compound meter and a shortened pickup', () => {
  const score = createDemo();
  score.meter = '6/8';
  score.parts[0].measures = [
    bar([note('eighth')], { pickup: true }),
    bar([note('half', { dotted: true })])
  ];
  score.parts[1].measures = score.parts[0].measures.map(measure =>
    bar([note('whole', { pitches: [], measureRest: true })], { pickup: measure.pickup }));
  const [pickup, next] = alignChoir(score);
  assert.equal(pickup.length, 8);
  assert.deepEqual(pickup.voices[1].map(token => [token.tick, token.beams]), [[0, 1]]);
  assert.equal(next.beat, 24);
  assert.deepEqual(next.voices[1].map(token => token.tick), [0, 8, 16, 24, 32, 40]);
  assert.equal(next.review, false);
});

test('a dense measure wraps at shared subdivisions without dropping symbols', () => {
  const score = createDemo();
  for (const part of score.parts) {
    part.measures = [bar(Array.from({ length: 16 }, () => note('sixteenth', { lyric: 'long syllable' })))];
  }
  const [dense] = alignChoir(score);
  const systems = choirSystems([dense], 320, () => 80);
  assert.ok(systems.length > 2);
  assert.ok(systems.every(system => system[0].width <= 320));
  assert.equal(systems.at(-1)![0].end, dense.length);
  assert.deepEqual(systems.flatMap(system => choirTokens(system[0], 1)), dense.voices[1]);
});

test('a timing discrepancy is marked, and the renderer rejects unmatched measures', () => {
  const score = createDemo();
  score.parts[1].measures[0].events.pop();
  const [first] = alignChoir(score);
  assert.equal(first.review, true);
  assert.equal(first.length, 64);
  score.parts[1].measures[2].page++;
  assert.match(choirLayoutIssue(score) ?? '', /unmatched measures/);
  assert.throws(() => alignChoir(score), /unmatched measures/);
});

test('editing a full-bar rest into a mixed measure keeps the following notes', () => {
  const score = createDemo();
  score.parts[0].measures[0].events = [
    note('half', { measureRest: true, pitches: [] }), note('half')
  ];
  const [first] = alignChoir(score);
  assert.deepEqual(first.voices[0].map(token => token.kind), ['rest', 'rest', 'note', 'extend']);
  assert.equal(first.review, true);
});
