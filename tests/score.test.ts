import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { assembleParts, recognizePage } from '../src/omr.ts';
import type { Raster } from '../src/omr.ts';
import { changeClef, createDemo, numbered, scoreText, signature } from '../src/score.ts';

function exercise(partCount = 1): Raster {
  const width = 850;
  const height = partCount === 4 ? 850 : 580;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  const plot = (x: number, y: number) => pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  const rectangle = (x: number, y: number, w: number, h: number) => {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) plot(x + dx, y + dy);
  };
  const staff = (top: number, positions: number[]) => {
    for (let i = 0; i < 5; i++) rectangle(65, top + i * 14, 720, 1);
    for (const x of [65, 405, 784]) rectangle(x, top, 2, 57);
    positions.forEach((position, index) => {
      const x = [160, 245, 325, 490, 575, 670][index];
      const y = top + 56 - position * 7;
      if (position === -2) rectangle(x - 13, y, 26, 2);
      for (let dy = -7; dy <= 7; dy++) {
        for (let dx = -10; dx <= 10; dx++) {
          if (((dx + dy * .38) / 8.7) ** 2 + (dy / 5.3) ** 2 < 1) plot(x + dx, y + dy);
        }
      }
      rectangle(x + 7, y - 43, 2, 42);
    });
  };
  staff(120, [-2, -1, 0, 1, 2, 3]);
  if (partCount === 2) staff(235, [0, 1, 2, 3, 4, 5]);
  if (partCount === 4) {
    staff(299, [0, 1, 2, 3, 4, 5]);
    staff(478, [4, 3, 2, 1, 0, -1]);
    staff(657, [1, 2, 3]);
    rectangle(65, 120, 2, 594);
    rectangle(580, 657 + 14, 16, 6);
    rectangle(280, 478, 2, 57);
  }
  return { width, height, pixels };
}

test('scale degree, accidental and octave use the source key', () => {
  assert.equal(signature('D', 'F'), 1);
  assert.equal(signature('Cm', 'E'), -1);
  assert.deepEqual(numbered({ step: 30 }, 'D'), { degree: 2, octave: 0, alteration: 0 });
  assert.deepEqual(numbered({ step: 31, accidental: 0 }, 'G'), { degree: 7, octave: -1, alteration: -1 });
  assert.deepEqual(numbered({ step: 35 }, 'C'), { degree: 1, octave: 1, alteration: 0 });
  assert.match(scoreText(createDemo()), /Soprano\n1 2 3 4\s+\|\s+5 6 7 1′/);
});

test('recognition reads ascending pitches and measure boundaries', () => {
  const { parts } = assembleParts([recognizePage(exercise(), 1, 'single')], 'single');
  assert.deepEqual(parts[0].measures.map(bar => bar.events.map(note => note.pitches.map(pitch => pitch.step))),
    [[[28], [29], [30]], [[31], [32], [33]]]);
  assert.ok(parts[0].measures.every(bar => bar.events.every(note => note.duration === 'quarter')));
});

test('same-system staves get independent parts and clefs', () => {
  const { parts } = assembleParts([recognizePage(exercise(2), 1, 'auto')], 'auto');
  assert.equal(parts.length, 2);
  assert.equal(parts[1].clef, 'bass');
  assert.deepEqual(parts[1].measures[0].events.map(note => note.pitches[0].step), [18, 19, 20]);
  changeClef(parts[1], 'treble');
  assert.deepEqual(parts[1].measures[0].events.map(note => note.pitches[0].step), [30, 31, 32]);
});

test('a shared bracket aligns wide scan staves and keeps a printed whole-bar rest', () => {
  const scan = recognizePage(exercise(4), 1, 'auto');
  assert.deepEqual(scan.groups.map(group => group.length), [4]);
  const { parts } = assembleParts([scan], 'auto');
  assert.deepEqual(parts.map(part => part.measures.length), [2, 2, 2, 2]);
  assert.ok(parts.every(part => part.measures[1].sourceX === parts[0].measures[1].sourceX));
  assert.equal(parts[3].measures[1].events[0]?.measureRest, true);
});

test('scan recognition distinguishes an augmentation dot, a flag, an open head and a tie', () => {
  const width = 830;
  const height = 450;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'black';
  const top = 165;
  const space = 14;
  for (let row = 0; row < 5; row++) ctx.fillRect(55, top + row * space, 725, 2);
  for (const x of [55, 355, 780]) ctx.fillRect(x, top, 2, 4 * space + 2);
  const note = (x: number, position: number, up: boolean, hollow = false) => {
    const y = top + (8 - position) * space / 2 + .5;
    ctx.beginPath();
    ctx.ellipse(x, y, 9.1, 5.9, -.32, 0, 2 * Math.PI);
    ctx.fill();
    if (hollow) {
      ctx.fillStyle = 'white';
      ctx.beginPath();
      ctx.ellipse(x, y, 5.3, 2.5, -.42, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = 'black';
    }
    ctx.fillRect(up ? x + 7 : x - 9, up ? y - 46 : y, 2.2, 46);
    return y;
  };
  note(143, -1, true);
  const dotted = note(223, 2, true);
  ctx.beginPath();
  ctx.arc(242, dotted - 6, 2.7, 0, 2 * Math.PI);
  ctx.fill();
  const flag = note(302, 2, false) + 46;
  ctx.beginPath();
  ctx.moveTo(294, flag);
  ctx.bezierCurveTo(295, flag - 11, 317, flag - 14, 307, flag - 37);
  ctx.bezierCurveTo(313, flag - 15, 296, flag - 18, 294, flag - 24);
  ctx.fill();
  const tied = note(386, 5, false, true);
  note(552, 5, false);
  ctx.strokeStyle = 'black';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(387, tied - 11);
  ctx.quadraticCurveTo(469, tied - 38, 551, tied - 11);
  ctx.stroke();

  const page = recognizePage({ width, height, pixels: ctx.getImageData(0, 0, width, height).data }, 1, 'single');
  const part = assembleParts([page], 'single').parts[0];
  const tokens = part.measures.map(bar => bar.events.map(note =>
    [note.pitches.map(pitch => pitch.staffPosition), note.duration, Boolean(note.dotted), Boolean(note.tieOut)]));
  assert.deepEqual(tokens, [
    [[[-1], 'quarter', false, false], [[2], 'quarter', true, false], [[2], 'eighth', false, false]],
    [[[5], 'half', false, true], [[5], 'quarter', false, false]]
  ]);
});

test('blank scans surface a readable error', () => {
  const raster = exercise();
  raster.pixels.fill(255);
  assert.throws(() => assembleParts([recognizePage(raster, 1, 'auto')], 'auto'), /No five-line staves/);
});
