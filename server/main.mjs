import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep, join } from 'node:path';
import { createGzip } from 'node:zlib';
import { createRelay } from './feed.mjs';
import { createScores, utcDay } from './scores.mjs';
import { RULESET } from '../src/game/config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const dev = process.argv.includes('--dev');
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 4181);
const dist = resolve(root, 'dist');
if (!dev && !existsSync(join(dist, 'index.html')))
  throw Error('Build the game first with npm run build.');
const dataDir = resolve(process.env.NEXT_BLOCK_DATA ?? join(root, '.local'));
const relay = createRelay({ archiveDir: join(dataDir, 'recordings') });
const scores = createScores(relay, join(dataDir, 'wallet-scores.json'), join(dataDir, 'scores.json'));
const history = [];
const clients = new Set();
const wire = (name, payload, id) =>
  (id == null ? '' : 'id: ' + id + '\n') +
  'event: ' +
  name +
  '\ndata: ' +
  JSON.stringify(payload) +
  '\n\n';
const detach = relay.subscribe((event) => {
  history.push(event);
  if (history.length > 1800) history.splice(0, 300);
  const frame = wire('feed', event, event.seq);
  for (const client of clients) {
    if (client.writableLength > 1024 * 1024) client.destroy();
    else client.write(frame);
  }
});
const pulse = setInterval(() => {
  for (const c of clients) c.write(': heartbeat\n\n');
}, 10000);
const acceptsGzip = (req) => /\bgzip\b/i.test(req.headers['accept-encoding'] ?? '');
const json = (res, code, obj) => {
  const body = JSON.stringify(obj),
    compress = body.length > 16000 && acceptsGzip(res.req);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept-Encoding',
    ...(compress ? { 'Content-Encoding': 'gzip' } : {}),
  });
  if (compress) {
    const gz = createGzip({ level: 3 });
    gz.on('error', () => res.destroy());
    gz.pipe(res);
    gz.end(body);
  } else res.end(body);
};
async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 3_000_000) throw Error('Replay is too large.');
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString() || '{}');
}
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};
function staticFile(path, req, res) {
  const file = resolve(dist, '.' + decodeURIComponent(path === '/' ? '/index.html' : path));
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    res.end();
    return;
  }
  const compress = acceptsGzip(req) && existsSync(file + '.gz');
  res.writeHead(200, {
    'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
    'X-Next-Block-Rules': RULESET,
    'Cache-Control': path.startsWith('/assets/') ? 'public,max-age=31536000,immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept-Encoding',
    ...(compress ? { 'Content-Encoding': 'gzip' } : {}),
  });
  if (req.method === 'HEAD') res.end();
  else
    createReadStream(compress ? file + '.gz' : file)
      .on('error', () => res.destroy())
      .pipe(res);
}
const server = http.createServer(async (req, res) => {
  try {
    const uri = new URL(req.url, 'http://localhost');
    const path = uri.pathname,
      query = uri.searchParams;
    if (
      req.method === 'POST' &&
      req.headers.origin &&
      new URL(req.headers.origin).host !== req.headers.host
    )
      return json(res, 403, { error: 'Origin mismatch.' });
    if (req.method === 'GET' && path === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 1500\n\n');
      const last = req.headers['last-event-id'];
      const envelope = relay.snapshot();
      if (
        last &&
        Number(last) <= envelope.sequence &&
        (Number(last) === envelope.sequence || history.some((e) => e.seq === Number(last) + 1))
      ) {
        for (const event of history)
          if (event.seq > Number(last)) res.write(wire('feed', event, event.seq));
      } else res.write(wire('hello', envelope, envelope.sequence));
      clients.add(res);
      res.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && path === '/api/feed') return json(res, 200, relay.snapshot());
    if (req.method === 'GET' && path === '/api/daily') return json(res, 200, await relay.daily(utcDay()));
    if (req.method === 'GET' && path === '/api/leaderboard') {
      const scope = query.get('scope') || 'daily';
      const epoch = Math.floor((relay.snapshot().snapshot?.tipHeight ?? 0) / 2016);
      return json(res, 200, {
        scope,
        day: utcDay(),
        epoch,
        entries: scores.list(scope, utcDay(), epoch).slice(0, 50),
      });
    }
    if (req.method === 'POST' && path === '/api/runs')
      return json(res, 201, await scores.create((await readBody(req)).mode));
    const resultPath = /^\/api\/runs\/([a-f\d-]{36})\/result$/.exec(path);
    if (req.method === 'POST' && resultPath)
      return json(res, 200, scores.finish(resultPath[1], await readBody(req)));
    if (path.startsWith('/api/')) return json(res, 404, { error: 'Unknown route.' });
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return json(res, 405, { error: 'Method unavailable.' });
    if (vite) return vite.middlewares(req, res);
    staticFile(path, req, res);
  } catch (error) {
    if (!res.headersSent) json(res, 400, { error: error.message });
    else res.end();
  }
});
const vite = dev
  ? await (
      await import('vite')
    ).createServer({ root, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' })
  : null;
await relay.start();
server.listen(port, host, () => console.log('Next Block  http://' + host + ':' + server.address().port));
async function stop() {
  clearInterval(pulse);
  detach();
  scores.close();
  for (const c of clients) c.end();
  await relay.stop();
  await vite?.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
