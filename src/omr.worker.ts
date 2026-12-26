import { recognizePage } from './omr';
import type { Raster } from './omr';
import type { Layout } from './score';

self.onmessage = (event: MessageEvent<{ raster: Raster; page: number; layout: Layout }>) => {
  const { raster, page, layout } = event.data;
  try {
    self.postMessage({ reading: recognizePage(raster, page, layout) });
  } catch {
    self.postMessage({ error: 'The notation on page ' + page + ' could not be read.' });
  }
};
