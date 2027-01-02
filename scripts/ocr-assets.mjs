import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('public/ocr', { recursive: true });
for (const [source, name] of [
  ['tesseract.js/dist/worker.min.js', 'worker.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  // AAPT renames .gz assets. Keep the stable URL and let Tesseract unpack the bytes.
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata'],
  ['tesseract.js-core/LICENSE', 'LICENSE']
]) {
  await copyFile('node_modules/' + source, 'public/ocr/' + name);
}
