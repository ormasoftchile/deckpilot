/**
 * Minimal static file server for the proof pipeline.
 *
 * Serves the DeckPilot web viewer production build (apps/viewer/dist) at `/`
 * and the proof demo decks (proof/scenarios/decks) at `/decks/`.
 *
 * No dependencies beyond Node's stdlib — the viewer's validateDeckUrl() allows
 * http:// on localhost, so the real app fetches decks exactly like in prod.
 */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.yaml': 'application/yaml; charset=utf-8',
  '.yml': 'application/yaml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mmd': 'text/plain; charset=utf-8',
  '.mermaid': 'text/plain; charset=utf-8',
};

/**
 * Start the static server.
 * @param {{ viewerDist: string, decksDir: string, slidesDir?: string, port?: number }} opts
 * @returns {Promise<{ origin: string, close: () => Promise<void> }>}
 */
export async function startServer({ viewerDist, decksDir, slidesDir, port = 0 }) {
  const roots = [
    { prefix: '/decks/', dir: decksDir },
    ...(slidesDir ? [{ prefix: '/slides/', dir: slidesDir }] : []),
    { prefix: '/', dir: viewerDist },
  ];

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith('/')) pathname += 'index.html';

      for (const root of roots) {
        if (root.prefix !== '/' && !pathname.startsWith(root.prefix)) continue;
        const rel = root.prefix === '/' ? pathname.slice(1) : pathname.slice(root.prefix.length);
        const filePath = path.resolve(root.dir, rel);
        // Path traversal guard: resolved path must stay inside the root.
        if (!filePath.startsWith(path.resolve(root.dir))) continue;
        let data;
        try {
          data = await fs.readFile(filePath);
        } catch {
          if (root.prefix === '/') continue;
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          res.end('Not found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME[ext] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(data);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(String(err));
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actualPort = server.address().port;
  return {
    origin: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
