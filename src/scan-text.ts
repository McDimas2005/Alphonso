import { createWorker, OEM, PSM } from 'tesseract.js';
import type { PageReading } from './omr';

type Worker = Awaited<ReturnType<typeof createWorker>>;
type Staff = PageReading['groups'][number][number];
type Word = { x: number; y: number; width: number; height: number; text: string; confidence: number };
type Region = { staff: Staff; left: number; top: number; right: number; bottom: number; verse?: number; tempo?: boolean };

export function startScanText() {
  const root = new URL('ocr/', document.baseURI);
  return createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: new URL('worker.js', root).href,
    corePath: new URL('tesseract-core-lstm.wasm.js', root).href,
    langPath: root.href,
    gzip: false,
    workerBlobURL: false
  }, { load_system_dawg: '0', load_freq_dawg: '0' });
}

function readWords(tsv: string, minimum: number): Word[] {
  return tsv.split('\n').flatMap(line => {
    const [level, , , , , , left, top, width, height, conf, text] = line.split('\t');
    return level === '5' && text?.trim() && Number(conf) >= minimum ?
      [{ x: Number(left), y: Number(top), width: Number(width), height: Number(height),
        confidence: Number(conf), text: text.trim() }] : [];
  });
}

function assignLyrics(region: Region, input: Word[]) {
  const layout = region.staff.text!;
  const onsets = layout.onsets.flat().filter(event => event.note.pitches.length);
  const row = input.filter(word => /\p{L}/u.test(word.text) || /^[-‐‑–—]$/.test(word.text))
    .sort((a, b) => a.x - b.x);
  const verse = region.verse ?? 0;
  let assigned = 0;
  let previous = -1;
  for (const word of row) {
    if (/^[-‐‑–—]$/.test(word.text)) {
      const note = onsets[previous]?.note;
      if (note && word.x - onsets[previous].x < layout.space * 5) {
        if (!verse && note.lyric && !/[-.!?,]$/.test(note.lyric)) note.lyric += '-';
        const alternate = note.alternateLyrics?.[verse - 1];
        if (alternate && !alternate.endsWith('-')) note.alternateLyrics![verse - 1] = alternate + '-';
      }
      continue;
    }
    const text = word.text.replace(/^\d+[.)]\s*/, '').replace(/[‐‑–—]/g, '-');
    const syllables = text.match(/[^-]+-?/g) ?? [];
    let offset = 0;
    for (const syllable of syllables) {
      const x = word.x + word.width * (offset + syllable.length / 2) / text.length;
      offset += syllable.length;
      if (!/\p{L}/u.test(syllable)) continue;
      let best = previous;
      let distance = layout.space * 2.35;
      for (let i = previous + 1; i < onsets.length; i++) {
        if (onsets[i].x > x + distance) break;
        const delta = Math.abs(onsets[i].x - x);
        if (delta < distance) { best = i; distance = delta; }
      }
      if (best <= previous) continue;
      previous = best;
      assigned++;
      const note = onsets[best].note;
      if (verse === 0) note.lyric = syllable;
      else (note.alternateLyrics ??= [])[verse - 1] = syllable;
      if (word.confidence < 65) note.uncertain = true;
    }
  }
  return assigned;
}

function assignTempo(group: Staff[], words: Word[], width: number) {
  const layout = group[0].text!;
  for (const equal of words.filter(word => word.text.includes('='))) {
    const aligned = words.filter(word => Math.abs(word.y + word.height - equal.y - equal.height) < layout.space * 1.45)
      .sort((a, b) => a.x - b.x);
    const index = aligned.indexOf(equal);
    const after = aligned[index + 1];
    const match = (equal.text + (after && after.x - equal.x - equal.width < layout.space * 2 ? after.text : ''))
      .match(/=\s*(\d{2,3})(?!\d)/);
    const bpm = Number(match?.[1]);
    if (!(bpm >= 25 && bpm <= 320)) continue;
    const before = aligned[index - 1];
    const anchor = before && equal.x - before.x < layout.space * 3 ? before.x : equal.x;
    const bar = Math.max(0, group[0].measures.findLastIndex(measure =>
      (measure.sourceX ?? 0) * width <= anchor));
    for (const staff of group) if (staff.measures[bar]) staff.measures[bar].tempo = bpm;
  }
}

function lyricRows(canvas: HTMLCanvasElement, staff: Staff): Region[] {
  const box = staff.text!;
  const left = Math.max(0, Math.floor(box.left - box.space * .7));
  const right = Math.min(canvas.width, Math.ceil(box.right + box.space * .55));
  const top = Math.ceil(box.bottom + box.space * 1.45);
  const bottom = Math.min(canvas.height, Math.floor(box.lyricBottom));
  if (bottom <= top || right <= left) return [];
  const projection = canvas.getContext('2d')!.getImageData(left, top, right - left, bottom - top);
  const rows: Region[] = [];
  let start = -1;
  let end = -1;
  const flush = () => {
    if (end - start + 1 >= box.space * .55) {
      rows.push({ staff, left, right, top: top + start - 2, bottom: top + end + 3, verse: rows.length });
    }
    start = -1;
    end = -1;
  };
  for (let y = 0; y < projection.height; y++) {
    let dark = 0;
    for (let x = 0; x < projection.width; x++) {
      if (projection.data[(y * projection.width + x) * 4] < 155) dark++;
    }
    if (dark >= Math.max(5, projection.width * .012) && dark < projection.width * .68) {
      if (start < 0) start = y;
      end = y;
    } else if (start >= 0 && y - end > box.space * .4) flush();
  }
  if (start >= 0) flush();
  return rows.slice(0, 4);
}

export async function readScanText(worker: Worker, canvas: HTMLCanvasElement, page: PageReading,
  signal: AbortSignal) {
  const strip = document.createElement('canvas');
  const scale = 2.5;
  const gutter = 16;
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
    for (const group of page.groups) {
      const top = group[0].text;
      if (!top) continue;
      const regions: Region[] = [{ staff: group[0], tempo: true,
        left: Math.max((group[0].measures[0]?.sourceX ?? 0) * canvas.width + top.space * .88,
          top.left - top.space * 10),
        right: Math.min(top.right, top.left + top.space * 8),
        top: Math.max(0, top.top - top.space * 4.6), bottom: top.top - top.space * .90 }];
      for (const staff of group) {
        if (staff.text?.onsets.some(bar => bar.some(event => event.note.pitches.length)))
          regions.push(...lyricRows(canvas, staff));
      }
      const verses = new Map<Staff, number>();
      for (const region of regions) {
        signal.throwIfAborted();
        const w = region.right - region.left;
        const h = region.bottom - region.top;
        if (w <= 0 || h < 5) continue;
        strip.width = Math.ceil(w * scale) + gutter * 2;
        strip.height = Math.ceil(h * scale) + gutter * 2;
        const ink = strip.getContext('2d');
        if (!ink) return;
        ink.fillStyle = 'white';
        ink.fillRect(0, 0, strip.width, strip.height);
        ink.drawImage(canvas, region.left, region.top, w, h, gutter, gutter, w * scale, h * scale);
        const { data } = await worker.recognize(strip, {}, { tsv: true });
        const words = readWords(data.tsv ?? '', region.tempo ? 0 : 22).map(word => ({
          ...word, x: region.left + (word.x - gutter) / scale,
          y: region.top + (word.y - gutter) / scale, width: word.width / scale, height: word.height / scale
        }));
        if (region.tempo) assignTempo(group, words, canvas.width);
        else {
          const verse = verses.get(region.staff) ?? 0;
          if (assignLyrics({ ...region, verse }, words)) verses.set(region.staff, verse + 1);
        }
      }
    }
  } finally {
    strip.width = strip.height = 0;
  }
}
