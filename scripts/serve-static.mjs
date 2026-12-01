#!/usr/bin/env node
/**
 * Minimal static server for the exported site (out/), used by the browser tests and `npm start`.
 * Usage: node scripts/serve-static.mjs [port] [directory]
 */
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const port = Number(process.argv[2] ?? 4173);
const root = resolve(process.argv[3] ?? 'out');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.eml': 'message/rfc822',
};

function fileFor(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  let p = join(root, clean);
  if (!p.startsWith(root)) return null;
  try {
    if (statSync(p).isDirectory()) p = join(p, 'index.html');
    statSync(p);
    return p;
  } catch {
    return null;
  }
}

createServer((req, res) => {
  const file = fileFor(req.url ?? '/');
  if (!file) {
    const nf = join(root, '404.html');
    res.writeHead(404, { 'content-type': TYPES['.html'] });
    try {
      createReadStream(nf).pipe(res);
    } catch {
      res.end('Not found');
    }
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(file).on('error', () => res.end()).pipe(res);
}).listen(port, '127.0.0.1', () => console.log(`Serving ${root} on http://127.0.0.1:${port}`));
