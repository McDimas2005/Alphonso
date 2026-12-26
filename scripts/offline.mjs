import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';

async function list(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(entries.map(entry => {
    const path = directory + '/' + entry.name;
    return entry.isDirectory() ? list(path) : path;
  }));
  return paths.flat().sort();
}

const files = (await list('dist')).filter(file => !file.endsWith('/sw.js'));
const version = createHash('sha256');
for (const file of files) {
  version.update(file);
  version.update(await readFile(file));
}
const cache = 'alphonso-' + version.digest('hex').slice(0, 16);
const assets = files.map(file => file.substring(4));
await writeFile('dist/sw.js', `
const CACHE = ${JSON.stringify(cache)};
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
});
self.addEventListener('activate', event => {
  const clean = async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('alphonso-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  };
  event.waitUntil(clean());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then(cache => cache.match('/index.html'))
      .then(response => response || fetch(event.request)));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(url.pathname))
      .then(response => response || fetch(event.request)));
  }
});
`);
