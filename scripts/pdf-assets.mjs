import { cp, mkdir } from 'node:fs/promises';

const target = 'public/pdfjs';
await mkdir(target, { recursive: true });
await Promise.all(['cmaps', 'standard_fonts', 'wasm', 'iccs'].map(folder =>
  cp('node_modules/pdfjs-dist/' + folder, target + '/' + folder, { recursive: true })));
