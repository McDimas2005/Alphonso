import { getDocument, GlobalWorkerOptions, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerURL from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { assembleParts } from './omr';
import type { PageReading } from './omr';
import type { Layout, Score } from './score';

GlobalWorkerOptions.workerSrc = workerURL;

export const MAX_SIZE_MB = 35;
export const MAX_PAGES = 30;

export interface ImportSettings { key: string; meter: string; layout: Layout }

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
  progress: (page: number, total: number) => void
): Promise<Score> {
  const pdf = await loadPdf(file, signal);
  let worker: Worker | undefined;
  try {
    if (pdf.numPages > MAX_PAGES) {
      throw new Error('This PDF has ' + pdf.numPages + ' pages. Split it into files of ' + MAX_PAGES + ' pages or fewer.');
    }
    worker = new Worker(new URL('./omr.worker.ts', import.meta.url), { type: 'module' });
    const reader = worker;
    const readings: PageReading[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      progress(page, pdf.numPages);
      const { canvas, canvasContext } = await renderPage(pdf, page, 2000, signal);
      const { width, height } = canvas;
      const pixels = canvasContext.getImageData(0, 0, width, height).data;
      canvas.width = canvas.height = 0;
      signal.throwIfAborted();
      readings.push(await new Promise<PageReading>((resolve, reject) => {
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
      }));
    }
    signal.throwIfAborted();
    return {
      id: crypto.randomUUID(),
      title: file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || 'Untitled score',
      key: settings.key, meter: settings.meter,
      sourceName: file.name,
      pageCount: pdf.numPages,
      updatedAt: Date.now(),
      ...assembleParts(readings, settings.layout)
    };
  } finally {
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
