import { getDocument, GlobalWorkerOptions, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerURL from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { connectTie, readEngraving } from './engraved';
import type { EngravedReading } from './engraved';
import { assembleParts } from './omr';
import type { PageReading } from './omr';
import type { startScanText } from './scan-text';
import { checkMeasureRhythm, measureLength, measureMeters, meterLength } from './score';
import type { Layout, Part, Score } from './score';
import { readGeometry } from './pdf-geometry';

GlobalWorkerOptions.workerSrc = workerURL;

export const MAX_SIZE_MB = 35;
export const MAX_PAGES = 30;

export interface ImportSettings { key: string; meter: string; layout: Layout }
type Result = Pick<EngravedReading, 'page' | 'parts' | 'warnings' | 'credits'> &
  { engraved: boolean; ties?: EngravedReading['ties'] };

async function loadPdf(blob: Blob, signal?: AbortSignal): Promise<PDFDocumentProxy> {
  signal?.throwIfAborted();
  const data = new Uint8Array(await blob.arrayBuffer());
  signal?.throwIfAborted();
  const root = new URL('pdfjs/', document.baseURI).href;
  const task = getDocument({
    data,
    cMapUrl: root + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: root + 'standard_fonts/',
    wasmUrl: root + 'wasm/', iccUrl: root + 'iccs/',
    enableXfa: false
  });
  const abort = () => { void task.destroy().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    let passwordProtected = false;
    task.onPassword = (_setPassword: (password: string) => void, reason: number) => {
      passwordProtected = reason === PasswordResponses.NEED_PASSWORD ||
        reason === PasswordResponses.INCORRECT_PASSWORD;
      abort();
    };
    try {
      return await task.promise;
    } catch (error) {
      if (passwordProtected) throw new Error('This PDF is password protected. Choose an unlocked copy.');
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === 'InvalidPDFException') {
        throw new Error('This PDF could not be opened. Try another copy of the score.');
      }
      throw error;
    }
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

async function renderPage(pdf: PDFDocumentProxy, pageNumber: number, maxDimension: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const page = await pdf.getPage(pageNumber);
  signal?.throwIfAborted();
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: maxDimension / Math.max(original.width, original.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const canvasContext = canvas.getContext('2d', { willReadFrequently: true });
  if (!canvasContext) throw new Error('This device could not render the PDF.');
  const render = page.render({ canvasContext, canvas, viewport, background: 'white' });
  const cancel = () => render.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await render.promise;
    return { canvas, canvasContext };
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    page.cleanup();
  }
}

export async function readScore(
  file: File, settings: ImportSettings, signal: AbortSignal,
  progress: (page: number, total: number, stage: 'symbols' | 'scan' | 'text') => void
): Promise<Score> {
  const pdf = await loadPdf(file, signal);
  let worker: Worker | undefined;
  let textWorker: Awaited<ReturnType<typeof startScanText>> | undefined;
  let textFailed = false;
  const stopText = () => {
    void textWorker?.terminate().catch(() => {});
    textWorker = undefined;
  };
  signal.addEventListener('abort', stopText, { once: true });
  try {
    if (pdf.numPages > MAX_PAGES) {
      throw new Error('This PDF has ' + pdf.numPages + ' pages. Split it into files of ' + MAX_PAGES + ' pages or fewer.');
    }
    const pages: (Result | PageReading)[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      progress(page, pdf.numPages, 'symbols');
      const pdfPage = await pdf.getPage(page);
      const viewport = pdfPage.getViewport({ scale: 1 });
      const geometry = readGeometry(await pdfPage.getOperatorList(), viewport.transform, id =>
        pdfPage.commonObjs.has(id) ? (pdfPage.commonObjs.get(id) as { name?: string }).name : undefined);
      signal.throwIfAborted();
      const engraved = readEngraving(geometry, page, settings.layout);
      if (engraved) {
        for (const part of engraved.parts) {
          for (const measure of part.measures) {
            if (measure.sourceY !== undefined) measure.sourceY /= viewport.height;
            if (measure.sourceX !== undefined) measure.sourceX /= viewport.width;
            if (measure.sourceWidth !== undefined) measure.sourceWidth /= viewport.width;
          }
        }
        pages.push({ ...engraved, engraved: true });
        pdfPage.cleanup();
        continue;
      }
      progress(page, pdf.numPages, 'scan');
      worker ??= new Worker(new URL('./omr.worker.ts', import.meta.url), { type: 'module' });
      const reader = worker;
      const { canvas, canvasContext } = await renderPage(pdf, page, 2000, signal);
      const { width, height } = canvas;
      const pixels = canvasContext.getImageData(0, 0, width, height).data;
      signal.throwIfAborted();
      const scan = await new Promise<PageReading>((resolve, reject) => {
        const cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        reader.onmessage = ({ data }) => {
          signal.removeEventListener('abort', cancel);
          if (data.error) reject(new Error(data.error));
          else resolve(data.reading);
        };
        reader.onerror = () => {
          signal.removeEventListener('abort', cancel);
          reject(new Error('The on-device recognizer could not start.'));
        };
        reader.postMessage({ raster: { width, height, pixels }, page, layout: settings.layout }, [pixels.buffer]);
      });
      if (!textFailed && scan.groups.length) {
        progress(page, pdf.numPages, 'text');
        try {
          const { startScanText, readScanText } = await import('./scan-text');
          textWorker ??= await startScanText();
          signal.throwIfAborted();
          await new Promise<void>((resolve, reject) => {
            const abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
            void readScanText(textWorker!, canvas, scan, signal).then(resolve, reject).finally(() =>
              signal.removeEventListener('abort', abort));
          });
        } catch {
          signal.throwIfAborted();
          textFailed = true;
          stopText();
        }
      }
      canvas.width = canvas.height = 0;
      for (const group of scan.groups) for (const staff of group) delete staff.text;
      pages.push(scan);
    }
    signal.throwIfAborted();
    const readings: Result[] = [];
    for (let i = 0; i < pages.length;) {
      const current = pages[i++];
      if ('engraved' in current) {
        readings.push(current);
        continue;
      }
      const scans = [current];
      while (i < pages.length) {
        const next = pages[i];
        if ('engraved' in next) break;
        scans.push(next);
        i++;
      }
      try {
        readings.push({ ...assembleParts(scans, settings.layout), page: current.page, engraved: false });
      } catch (error) {
        if (scans.length === pages.length) throw error;
        readings.push({ parts: [], warnings: ['No notation could be read on page ' + scans.map(scan => scan.page).join(', ') + '.'],
          page: current.page, engraved: false });
      }
    }
    if (!readings.some(reading => reading.parts.length)) {
      throw new Error('Alphonso could not read notation on these pages. Try a clearer PDF.');
    }
    const first = readings.find(reading => reading.parts[0]?.measures.length);
    const sourceKey = first?.parts[0].measures[0].key ?? 'C';
    const sourceMeter = readings.find(reading => reading.parts[0]?.measures[0]?.meter)
      ?.parts[0].measures[0].meter ?? '4/4';
    const parts: Part[] = [];
    for (const [pageIndex, reading] of readings.entries()) {
      reading.parts.forEach((part, index) => {
        connectTie(readings[pageIndex - 1]?.ties?.[index]?.outgoing, reading.ties?.[index]?.incoming);
        parts[index] ??= { name: part.name, clef: part.clef, measures: [] };
        parts[index].measures.push(...part.measures);
      });
    }
    const result: Score = {
      id: crypto.randomUUID(),
      title: file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || 'Untitled score',
      key: settings.key === 'auto' ? sourceKey : settings.key,
      meter: settings.meter === 'auto' ? sourceMeter : settings.meter,
      sourceName: file.name,
      pageCount: pdf.numPages,
      credits: first?.credits,
      updatedAt: Date.now(),
      parts,
      reading: readings.every(reading => reading.engraved) ? 'engraved' :
        readings.some(reading => reading.engraved) ? 'mixed' : 'optical',
      warnings: [...new Set([
        ...readings.flatMap(reading => reading.warnings),
        ...(readings.every(reading => reading.engraved) ? [] :
          ['Scanned pages need review. Compare notes, lyrics and tempo with the source.']),
        ...(textFailed ? ['Text recognition could not finish. Check lyrics and tempo in the source.'] : []),
        ...(new Set(readings.filter(reading => reading.parts.length).map(reading => reading.parts.length)).size > 1
          ? ['Staff counts vary across pages. Check part assignments and measure alignment.'] : [])
      ])]
    };
    const opening = parts.flatMap(part => part.measures.slice(0, 1));
    if (result.reading !== 'optical' && opening.length === parts.length &&
      opening.every(measure => measure.page === 1 && measure.events.length &&
        !measure.events.some(event => event.measureRest))) {
      const length = measureLength(opening[0]);
      if (length > 0 && length < meterLength(result.meter) &&
        opening.every(measure => measureLength(measure) === length)) {
        opening.forEach(measure => { measure.pickup = true; });
      }
    }
    for (const part of parts) {
      let key = sourceKey;
      let meter = sourceMeter;
      for (const measure of part.measures) {
        if (measure.key === key) delete measure.key;
        if (measure.meter === meter) delete measure.meter;
        key = measure.key ?? key;
        meter = measure.meter ?? meter;
      }
      const meters = measureMeters(result, part);
      part.measures.forEach((measure, index) => { measure.review = checkMeasureRhythm(measure, meters[index]); });
    }
    return result;
  } finally {
    signal.removeEventListener('abort', stopText);
    stopText();
    worker?.terminate();
    await pdf.destroy();
  }
}

export async function sourcePreview(source: Blob, page: number, signal: AbortSignal) {
  const pdf = await loadPdf(source, signal);
  try {
    const { canvas } = await renderPage(pdf, page, 1450, signal);
    return canvas;
  } finally {
    await pdf.destroy();
  }
}
