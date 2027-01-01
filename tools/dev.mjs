// Run Apex Coaching on this computer: node tools/dev.mjs  (then open http://localhost:8788)
// Uses a local SQLite file (dev.sqlite) in place of D1. Coach log-in: coach / the COACH_PASSWORD below.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import worker from '../worker/index.js';
import { d1 } from './d1.mjs';

const PORT = +process.env.PORT || 8788;
const env = { DB: d1(process.env.DB_PATH || 'dev.sqlite'), BACKUP: d1(process.env.BACKUP_PATH || (process.env.DB_PATH || 'dev.sqlite').replace(/(\.sqlite)?$/, '-backup.sqlite')), COACH_PASSWORD: process.env.COACH_PASSWORD || 'Dev4me12', COACH_USERNAME: 'coach', COACH_NAME: 'Coach Breeze' };
const root = new URL('../public/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

export function serve(port = PORT, e = env) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }), e);
      const headers = Object.fromEntries(r.headers);
      // browsers on http://localhost keep Secure cookies; keep the header as the Worker sends it
      res.writeHead(r.status, headers); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (p.endsWith('/')) p += 'index.html';
    try { const buf = await readFile(join(root, p)); res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(buf); }
    catch { const buf = await readFile(join(root, 'index.html')); res.writeHead(200, { 'content-type': TYPES['.html'] }); res.end(buf); }
  });
  return new Promise((ok) => server.listen(port, () => ok(server)));
}
if (import.meta.url === `file://${process.argv[1]}`) serve().then(() => console.log(`Apex Coaching on http://localhost:${PORT}  (coach / ${env.COACH_PASSWORD})`));
