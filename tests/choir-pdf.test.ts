import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { printChoir } from '../src/choir-pdf.ts';
import { createDemo } from '../src/score.ts';
import type { Duration } from '../src/score.ts';

test('the primary beam is above the shorter subdivision beams and clear of octave dots', () => {
  const score = createDemo();
  const durations: Duration[] = ['eighth', 'sixteenth', 'thirtySecond', 'thirtySecond', 'quarter', 'half'];
  score.parts[0].measures = [{
    page: 1,
    events: durations.map(duration => ({ duration, pitches: [{ step: 35 }] }))
  }];
  score.parts[1].measures = [{ page: 1, events: [{ duration: 'whole', pitches: [{ step: 21 }] }] }];

  const ctx = createCanvas(794, 1123).getContext('2d');
  const lines: Array<{ length: number; y: number }> = [];
  const dotRows: number[] = [];
  let start = { x: 0, y: 0 };
  const moveTo = ctx.moveTo.bind(ctx);
  const lineTo = ctx.lineTo.bind(ctx);
  const arc = ctx.arc.bind(ctx);
  ctx.moveTo = (x, y) => {
    start = { x, y };
    moveTo(x, y);
  };
  ctx.lineTo = (x, y) => {
    if (y === start.y) lines.push({ length: Math.abs(x - start.x), y });
    lineTo(x, y);
  };
  ctx.arc = (x, y, radius, from, to, counterclockwise) => {
    if (radius === .98) dotRows.push(y);
    arc(x, y, radius, from, to, counterclockwise);
  };

  printChoir(score, ctx as unknown as CanvasRenderingContext2D, {
    left: 56, right: 738, top: 160, bottom: 1061,
    newPage() { assert.fail('This test score should fit on one page.'); }
  });

  assert.equal(lines.length, 3);
  const [primary, secondary, tertiary] = lines.sort((a, b) => a.y - b.y);
  assert.ok(primary.length > secondary.length && secondary.length > tertiary.length);
  assert.ok(dotRows.length > 0);
  assert.ok(tertiary.y < Math.min(...dotRows));
});
