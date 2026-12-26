import { Capacitor, registerPlugin } from '@capacitor/core';
import { jsPDF } from 'jspdf';
import { accidentalText, keyLabel, numbered, rhythm, scoreText } from './score';
import type { NoteEvent, Score } from './score';

const LocalFiles = registerPlugin<{
  save(options: { name: string; mime: string; base64: string }): Promise<{ saved: boolean }>;
  copy(options: { text: string }): Promise<void>;
}>('LocalFiles');

function safeName(title: string) {
  return title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 90) || 'Alphonso';
}

async function save(file: Blob, name: string) {
  if (Capacitor.getPlatform() === 'android') {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return (await LocalFiles.save({ name, mime: file.type, base64 })).saved;
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

export async function copyScore(score: Score) {
  const content = scoreText(score);
  if (Capacitor.getPlatform() === 'android') {
    await LocalFiles.copy({ text: content });
  } else {
    await navigator.clipboard.writeText(content);
  }
}

export async function exportText(score: Score) {
  return save(new Blob([scoreText(score)], { type: 'text/plain' }), safeName(score.title) + '.txt');
}

export async function exportPdf(score: Score) {
  await document.fonts.ready;
  const width = 794;
  const height = 1123;
  const margin = 56;
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PDF rendering is unavailable on this device.');
  ctx.scale(2, 2);
  const pdf = new jsPDF({ format: 'a4', compress: true, putOnlyUsedFonts: true });
  pdf.setProperties({ title: score.title, creator: 'Alphonso Studio' });
  let y = 0;
  let page = 0;

  const text = (value: string, x: number, baseline: number, size: number, weight: number,
      color = '#192139', align: CanvasTextAlign = 'left', max?: number) => {
    ctx.font = weight + ' ' + size + 'px "DM Sans Variable", sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, baseline, max);
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color = '#192139') => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const dot = (x: number, top: number) => {
    ctx.beginPath();
    ctx.fillStyle = '#192139';
    ctx.arc(x, top, 1.65, 0, Math.PI * 2);
    ctx.fill();
  };

  function startPage() {
    ctx!.fillStyle = '#ffffff';
    ctx!.fillRect(0, 0, width, height);
    text(score.title, margin, 73, 34, 800, '#192139', 'left', width - margin * 2);
    text('1 = ' + keyLabel(score.key) + '   /   ' + score.meter, margin, 105, 16, 600, '#475984');
    line(margin, 124, width - margin, 124, '#dce3f4');
    y = 151;
  }

  function commitPage() {
    page++;
    text('ALPHONSO STUDIO', margin, height - 42, 11, 700, '#526185');
    text(String(page), width - margin, height - 42, 12, 600, '#526185', 'right');
    if (page > 1) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  }

  function drawEvent(event: NoteEvent, x: number, base: number) {
    const { underlines, holds, restCount } = rhythm(event);
    const pitches = [...event.pitches].sort((a, b) => a.step - b.step);
    for (const [index, pitch] of pitches.entries()) {
      const { degree, octave, alteration } = numbered(pitch, score.key);
      const baseline = base - index * 33;
      text(accidentalText(alteration) + degree, x, baseline, 20, 750, '#192139', 'center');
      for (let dotIndex = 0; dotIndex < Math.abs(octave); dotIndex++) {
        dot(x, octave > 0 ? baseline - 20 - dotIndex * 4 : baseline + 6 + dotIndex * 4);
      }
    }
    if (!pitches.length) {
      for (let i = 0; i < restCount; i++) text('0', x + i * 21, base, 20, 750, '#192139', 'center');
    }
    for (let i = 0; i < underlines; i++) line(x - 7, base + 4 + i * 3, x + 7, base + 4 + i * 3);
    if (event.dotted) dot(x + 13 + (restCount - 1) * 21, base - 7);
    for (let i = 0; i < holds; i++) line(x + 20 + i * 21, base - 6, x + 31 + i * 21, base - 6);
    if (event.lyric) text(event.lyric, x, base + 31, 13, 500, '#475984', 'center', 62);
  }

  startPage();
  for (const part of score.parts) {
    let x = margin;
    let maxChord = 1;
    let row: Array<{ events: NoteEvent[]; width: number; number?: number; end: boolean }> = [];
    let needsHeading = true;
    const eventWidth = (event: NoteEvent) => {
      const timing = rhythm(event);
      return Math.max(event.lyric ? 70 : 38, 36 + Math.max(timing.holds, timing.restCount - 1) * 21);
    };
    function flush() {
      if (!row.length) return;
      const rowHeight = 105 + (maxChord - 1) * 33;
      if (y + rowHeight + (needsHeading ? 30 : 0) > height - 75) {
        commitPage();
        startPage();
        needsHeading = true;
      }
      if (needsHeading) {
        text(part.name, margin, y + 15, 18, 800, '#2948c2', 'left', width - margin * 2);
        y += 32;
        needsHeading = false;
      }
      const base = y + 53 + (maxChord - 1) * 33;
      x = margin;
      for (const bar of row) {
        if (bar.number !== undefined) text(String(bar.number), x + 8, y + 10, 11, 700, '#526185');
        let cursor = x + 23;
        for (const event of bar.events) {
          drawEvent(event, cursor, base);
          cursor += eventWidth(event);
        }
        if (bar.end) line(x + bar.width - 3, base - 18, x + bar.width - 3, base + 7, '#536289');
        x += bar.width;
      }
      y += rowHeight;
      row = [];
      maxChord = 1;
      x = margin;
    }

    for (const [index, measure] of part.measures.entries()) {
      let cursor = 0;
      do {
        const segment: NoteEvent[] = [];
        let barWidth = 35;
        if (x + barWidth + (measure.events[cursor] ? eventWidth(measure.events[cursor]) : 0) > width - margin) flush();
        const fullWidth = 35 + measure.events.slice(cursor).reduce((sum, event) => sum + eventWidth(event), 0);
        if (x > margin && fullWidth <= width - 2 * margin && x + fullWidth > width - margin) flush();
        const start = cursor;
        while (cursor < measure.events.length && x + barWidth + eventWidth(measure.events[cursor]) <= width - margin) {
          const event = measure.events[cursor++];
          barWidth += eventWidth(event);
          segment.push(event);
          maxChord = Math.max(maxChord, event.pitches.length);
        }
        row.push({ events: segment, width: barWidth, number: start === 0 ? index + 1 : undefined,
          end: cursor === measure.events.length });
        x += barWidth;
        if (cursor < measure.events.length) flush();
      } while (cursor < measure.events.length);
    }
    flush();
    y += 8;
  }
  commitPage();
  canvas.width = canvas.height = 0;
  return save(pdf.output('blob'), safeName(score.title) + ' - Numbered notation.pdf');
}
