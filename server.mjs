// Runs Spindle at http://localhost:8080.
//   HUBSPOT_TOKEN       your HubSpot private app's access token; without it Spindle uses a pretend portal
//   SPINDLE_PASSWORD    a password for the app (needed when it isn't on your own computer)
//   SPINDLE_DATA_DIR    where the log and settings are kept (default ./data)
//   SPINDLE_AUTO_MINUTES  how often automatic jobs check for new and changed contacts (default 15; 0 turns them off)
//   PORT                port to listen on (default 8080)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubspot } from './src/hubspot.js';
import { demoHubSpot } from './src/demo.js';
import { Runs } from './src/runs.js';
import { Engine } from './src/engine.js';
import { createHandler, optionsFromEnv, nodeAdapter } from './src/handler.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(here, 'site', 'app');
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The app's own files, or null. */
export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel === '/') rel = '/index.html';
  const parts = rel.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  // Shared files (fonts, logo) come from site/; the app's own from site/app/.
  const base = ['fonts', 'logo.svg', 'favicon.svg'].includes(parts[0]) ? SITE : APP;
  const file = path.join(base, ...parts);
  return file.startsWith(base + path.sep) ? file : null;
}

export function createServer({ env = process.env, hs, dataDir } = {}) {
  const client = hs ?? (env.HUBSPOT_TOKEN ? hubspot({ token: env.HUBSPOT_TOKEN }) : demoHubSpot());
  const engine = new Engine({ hs: client, runs: new Runs(dataDir ?? env.SPINDLE_DATA_DIR ?? path.join(here, 'data')) });
  const api = nodeAdapter(createHandler({ engine, ...optionsFromEnv(env) }));
  const server = http.createServer(async (req, res) => {
    try {
      const out = await api(req);
      if (out) { res.writeHead(out.status, out.headers); return res.end(out.body); }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      const file = staticFile(new URL(req.url, 'http://localhost').pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Something went wrong.');
    }
  });
  server.engine = engine;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Spindle is running at http://localhost:${port}`);
    if (server.engine.hs.demo) console.log('  No HUBSPOT_TOKEN set, so Spindle is using a pretend portal. Nothing real is changed.');
    if (!process.env.SPINDLE_PASSWORD) console.log('  No SPINDLE_PASSWORD set, so the app only works from this computer.');
  });
  const minutes = process.env.SPINDLE_AUTO_MINUTES === undefined ? 15 : Number(process.env.SPINDLE_AUTO_MINUTES);
  if (minutes > 0) {
    setInterval(async () => {
      try {
        for (const run of await server.engine.auto()) console.log(`Automatic ${run.job}: ${run.changes.length} changes, ${run.links.length} links.`);
      } catch (e) { console.error(`Automatic run stopped: ${e.message}`); }
    }, minutes * 60_000).unref();
  }
}
