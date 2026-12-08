import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const paths = [];
async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await scan(path);
    else if (entry.name !== 'sw.js' && !entry.name.endsWith('.gz')) paths.push(path);
  }
}
await scan(dist);
const hash = createHash('sha256');
for (const path of paths.sort()) {
  const bytes = await readFile(path);
  hash.update(bytes);
  if (bytes.length > 16000 && /\.(?:json|js|css)$/.test(path))
    await writeFile(path + '.gz', gzipSync(bytes, { level: 9 }));
}
const version = 'next-block-' + hash.digest('hex').slice(0, 12);
const files = ['/', ...paths.map((path) => '/' + relative(dist, path))];
const worker = `const CACHE=${JSON.stringify(version)},FILES=${JSON.stringify(files)};
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('next-block-') && k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==location.origin)return;
  if(url.pathname==='/api/daily'){
    const cacheKey='/offline-daily/'+new Date().toISOString().slice(0,10);
    event.respondWith(fetch(req).then(async response=>{if(response.ok){const cache=await caches.open(CACHE);await cache.put(cacheKey,response.clone());}return response;}).catch(()=>caches.match(cacheKey).then(r=>r||Response.error())));return;
  }
  if(url.pathname.startsWith('/api/'))return;
  if(req.mode==='navigate'){event.respondWith(fetch(req).catch(()=>caches.match('/index.html')));return;}
  if(FILES.includes(url.pathname))event.respondWith(caches.match(url.pathname).then(r=>r||fetch(req)));
});`;
await writeFile(join(dist, 'sw.js'), worker);
console.log('Offline cache includes ' + files.length + ' local game assets.');
