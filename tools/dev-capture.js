import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Dev-server only. Lets the page POST a rendered image back to disk:
 *
 *   fetch('/__capture?name=hero.png', { method: 'POST', body: blob })
 *
 * Files land in .captures/. This exists so renders can be checked without a
 * human watching the screen; it is never part of a production build.
 */
export default function devCapture() {
  return {
    name: 'dev-capture',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__capture', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          return res.end('POST only');
        }
        const q = new URL(req.originalUrl || req.url, 'http://localhost');
        const name = (q.searchParams.get('name') || 'capture.png').replace(/[^\w.-]/g, '_');
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const out = resolve(server.config.root, '.captures', name);
          mkdirSync(dirname(out), { recursive: true });
          const buf = Buffer.concat(chunks);
          writeFileSync(out, buf);
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ ok: true, path: out, bytes: buf.length }));
        });
      });
    },
  };
}
