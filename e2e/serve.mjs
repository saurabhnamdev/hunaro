// Serves the production build and forwards /api and /media, like Caddy does in production.
import { createServer, request } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const root = new URL('../frontend/dist/frontend/browser', import.meta.url).pathname;
const [port, backend] = [Number(process.argv[2]), Number(process.argv[3])];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (/^\/(api|media)\//.test(path)) {
    const proxied = request({ port, host: '127.0.0.1', ...{ port: backend }, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    proxied.on('error', () => res.writeHead(502).end('bad gateway'));
    return req.pipe(proxied);
  }
  let file = join(root, normalize(path));
  if (!existsSync(file) || statSync(file).isDirectory()) file = extname(path) ? '' : join(root, 'index.html');
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(readFileSync(file));
}).listen(port, '127.0.0.1');
