import { Capacitor, registerPlugin } from '@capacitor/core';
import { jsPDF } from 'jspdf';
import { saveOnAndroid } from './android-export';
import type { AndroidExports } from './android-export';
import { printChoir } from './choir-pdf';
import { accidentalText, eventLyrics, keyLabel, measureKeys, measureMeters, numbered, rhythm, scoreText } from './score';
import type { NoteEvent, Score } from './score';

const LocalFiles = registerPlugin<AndroidExports & {
  copy(options: { text: string }): Promise<void>;
}>('LocalFiles');

function safeName(title: string) {
  return title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 90) || 'Alphonso';
}

async function save(file: Blob, name: string) {
  if (Capacitor.getPlatform() === 'android') return saveOnAndroid(LocalFiles, file, name);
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

export async function exportPdf(score: Score, layout: 'choir' | 'separate' = 'separate') {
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

  function startPage(key = score.key, meter = score.meter) {
    ctx!.fillStyle = '#ffffff';
    ctx!.fillRect(0, 0, width, height);
    const choir = layout === 'choir';
    const ink = choir ? '#191919' : '#192139';
    const caption = choir ? '#424242' : '#475984';
    text(score.title, margin, 73, 34, 800, ink, 'left', width - margin * 2);
    text('1 = ' + keyLabel(key) + '   ·   ' + meter, margin, 105, 16, 600, caption);
    const credits = page === 0 ? score.credits ?? [] : [];
    credits.forEach((value, index) => text(value, margin, 128 + index * 15, 12, 550, caption,
      'left', width - margin * 2));
    const divider = 124 + credits.length * 15;
    line(margin, divider, width - margin, divider, choir ? '#dedede' : '#dce3f4');
    y = divider + (choir ? 20 : 27);
  }

  function commitPage() {
    page++;
    const caption = layout === 'choir' ? '#525252' : '#526185';
    text(score.reading === 'optical' || score.reading === 'mixed' ?
      'ALPHONSO STUDIO  ·  REVIEW SCANNED NOTATION AGAINST THE SOURCE' : 'ALPHONSO STUDIO',
    margin, height - 42, 11, 700, caption);
    text(String(page), width - margin, height - 42, 12, 600, caption, 'right');
    if (page > 1) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  }

  function drawEvent(event: NoteEvent, x: number, base: number, key: string, tiedX: number) {
    const { underlines, holds, restCount } = rhythm(event);
    const pitches = [...event.pitches].sort((a, b) => a.step - b.step);
    for (const [index, pitch] of pitches.entries()) {
      const { degree, octave, alteration } = numbered(pitch, key);
      const baseline = base - index * 33;
      text(accidentalText(alteration) + degree, x, baseline, 20, 750, '#192139', 'center');
      for (let dotIndex = 0; dotIndex < Math.abs(octave); dotIndex++) {
        dot(x, octave > 0 ? baseline - 20 - dotIndex * 4 : baseline + 8 + underlines * 2 + dotIndex * 4);
      }
    }
    if (!pitches.length) {
      for (let i = 0; i < restCount; i++) text('0', x + i * 21, base, 20, 750, '#192139', 'center');
    }
    for (let i = 0; i < underlines; i++) line(x - 7, base + 4 + i * 3, x + 7, base + 4 + i * 3);
    if (event.dotted) dot(x + 13 + (restCount - 1) * 21, base - 7);
    for (let i = 0; i < holds; i++) line(x + 20 + i * 21, base - 6, x + 31 + i * 21, base - 6);
    eventLyrics(event).forEach((lyric, index) => {
      if (lyric) text(lyric, x, base + 34 + index * 16, 13, 500, '#475984', 'center', 62);
    });
    if (event.measureRest) text('bar', x + 10, base, 10, 600, '#475984');
    if (event.tieOut) {
      const high = base - 24 - (pitches.length - 1) * 33;
      ctx!.beginPath();
      ctx!.strokeStyle = '#536289';
      ctx!.moveTo(x + 4, high);
      ctx!.quadraticCurveTo((x + tiedX) / 2, high - 10, tiedX - 3, high);
      ctx!.stroke();
    }
    if (event.fermata) {
      const high = base - 34 - Math.max(0, pitches.length - 1) * 33;
      ctx!.beginPath();
      ctx!.strokeStyle = '#192139';
      ctx!.arc(x, high, 6, Math.PI, 2 * Math.PI);
      ctx!.stroke();
      dot(x, high - 2);
    }
  }

  startPage();
  if (layout === 'choir') {
    printChoir(score, ctx, {
      left: margin, right: width - margin, top: y, bottom: height - 62,
      newPage(key, meter) {
        commitPage();
        startPage(key, meter);
        return y;
      }
    });
    commitPage();
    canvas.width = canvas.height = 0;
    return save(pdf.output('blob'), safeName(score.title) + ' - Choir score.pdf');
  }
  for (const part of score.parts) {
    const activeKeys = measureKeys(score, part);
    const activeMeters = measureMeters(score, part);
    let x = margin;
    let maxChord = 1;
    let row: Array<{
      events: NoteEvent[]; width: number; number?: number; end: boolean; key: string; meter: string;
      label?: string; repeatStart?: boolean; repeatEnd?: boolean; review?: boolean;
    }> = [];
    let needsHeading = true;
    const eventWidth = (event: NoteEvent) => {
      const timing = rhythm(event);
      ctx!.font = '500 13px "DM Sans Variable", sans-serif';
      const lyric = Math.max(0, ...eventLyrics(event).map(value => value ?
        Math.min(72, ctx!.measureText(value).width + 14) : 0));
      return Math.max(34, lyric, 34 + Math.max(timing.holds, timing.restCount - 1) * 21);
    };
    function flush() {
      if (!row.length) return;
      const label = row.find(bar => bar.label)?.label;
      const labelHeight = label ? 22 : 0;
      const verses = Math.max(1, ...row.flatMap(bar => bar.events.map(event => eventLyrics(event).length)));
      const rowHeight = 105 + labelHeight + (maxChord - 1) * 33 + (verses - 1) * 16;
      if (y + rowHeight + (needsHeading ? 30 : 0) > height - 75) {
        commitPage();
        startPage(row[0].key, row[0].meter);
        needsHeading = true;
      }
      if (needsHeading) {
        text(part.name, margin, y + 15, 18, 800, '#2948c2', 'left', width - margin * 2);
        y += 32;
        needsHeading = false;
      }
      if (label) text(label, margin, y + 11, 13, 760, '#2948c2', 'left', width - margin * 2);
      const base = y + labelHeight + 53 + (maxChord - 1) * 33;
      x = margin;
      for (const [barIndex, bar] of row.entries()) {
        if (bar.number !== undefined) text(String(bar.number), x + 8, y + labelHeight + 10, 11, 700,
          bar.review ? '#9b600e' : '#526185');
        if (bar.repeatStart) {
          line(x + 3, base - 18, x + 3, base + 7);
          line(x + 6, base - 18, x + 6, base + 7);
          dot(x + 10, base - 9);
          dot(x + 10, base - 3);
        }
        let cursor = x + 23;
        for (const [eventIndex, event] of bar.events.entries()) {
          const advance = eventWidth(event);
          const tiedX = eventIndex < bar.events.length - 1 ? cursor + advance :
            barIndex < row.length - 1 ? x + bar.width + 23 : cursor + Math.min(advance - 4, 25);
          drawEvent(event, cursor, base, bar.key, tiedX);
          cursor += advance;
        }
        if (bar.end) line(x + bar.width - 3, base - 18, x + bar.width - 3, base + 7, '#536289');
        if (bar.repeatEnd) {
          line(x + bar.width - 6, base - 18, x + bar.width - 6, base + 7);
          dot(x + bar.width - 10, base - 9);
          dot(x + bar.width - 10, base - 3);
        }
        x += bar.width;
      }
      y += rowHeight;
      row = [];
      maxChord = 1;
      x = margin;
    }

    for (const [index, measure] of part.measures.entries()) {
      const label = [measure.section, measure.ending ? 'Ending ' + measure.ending : '', measure.pickup ? 'Pickup' : '',
        measure.key || index === 0 ? '1 = ' + keyLabel(activeKeys[index]) : '',
        measure.meter || index === 0 ? activeMeters[index] : '',
        measure.tempo ? '♩ = ' + measure.tempo : ''].filter(Boolean).join('   ·   ');
      if (label) flush();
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
          key: activeKeys[index], meter: activeMeters[index], label: start === 0 ? label : undefined,
          end: cursor === measure.events.length, repeatStart: start === 0 && measure.repeatStart,
          repeatEnd: cursor === measure.events.length && measure.repeatEnd, review: Boolean(measure.review) });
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
