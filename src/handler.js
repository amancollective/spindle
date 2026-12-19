// The HTTP side of Spindle, independent of any server framework.
import crypto from 'node:crypto';
import { JOBS } from './jobs.js';

const MAX_BODY = 200 * 1024;
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const SHOW = 500; // rows a preview sends to the page; the counts cover everything

export function optionsFromEnv(env = process.env) {
  return { password: env.SPINDLE_PASSWORD || '', trustProxy: env.SPINDLE_TRUST_PROXY === '1' };
}

/** @param {{ engine: import('./engine.js').Engine, password?: string, trustProxy?: boolean }} o */
export function createHandler({ engine, password = '', trustProxy = false }) {
  const json = (status, data, extra = {}) => ({ status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }, body: JSON.stringify(data) });

  function allowed(req) {
    // Behind a proxy, the last forwarded address is the one the proxy saw.
    const remote = trustProxy ? String(req.headers?.['x-forwarded-for'] || '').split(',').pop().trim() || req.remote : req.remote;
    if (!password) return LOOPBACK(remote) && !(req.headers?.['x-forwarded-for'] && !trustProxy);
    const m = /^Basic\s+(.+)$/i.exec(String(req.headers?.authorization || ''));
    if (!m) return false;
    const decoded = Buffer.from(m[1], 'base64').toString('utf8');
    return same(decoded.slice(decoded.indexOf(':') + 1), password);
  }

  const trim = (p) => ({ ...p, changes: p.changes.slice(0, SHOW), links: p.links.slice(0, SHOW), groups: p.groups.slice(0, SHOW), skipped: p.skipped.slice(0, SHOW), counts: { changes: p.changes.length, records: new Set(p.changes.map((c) => c.id)).size, links: p.links.length, groups: p.groups.length, skipped: p.skipped.length } });

  return async function handle(req) {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();
    if (route === '/health') return json(200, { ok: true, name: 'spindle' });
    if (!route.startsWith('/api/')) return null;
    if (!allowed(req)) return json(401, { error: password ? 'Sign in with the Spindle password.' : 'Set SPINDLE_PASSWORD to use Spindle from another computer.' }, password ? { 'WWW-Authenticate': 'Basic realm="Spindle", charset="UTF-8"' } : {});
    if (method !== 'GET' && req.headers?.['x-spindle'] !== '1') return json(403, { error: "Changes must come from Spindle's own page." });
    let body = {};
    if (method !== 'GET') {
      const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body ?? '');
      if (raw.length > MAX_BODY) return json(413, { error: 'That request is too big.' });
      try { body = JSON.parse(raw || '{}') ?? {}; } catch { return json(400, { error: "The request isn't valid JSON." }); }
    }
    try {
      if (route === '/api/status' && method === 'GET') {
        let portal = null, problem = null;
        try { portal = (await engine.hs.account())?.portalId ?? null; } catch (e) { if (e.status === 401 || e.status === 0) problem = e.message; }
        return json(200, { demo: Boolean(engine.hs.demo), portal, problem, jobs: JOBS, settings: engine.settings() });
      }
      if (route === '/api/settings' && method === 'PUT') return json(200, { settings: engine.saveSettings(body.settings ?? body) });
      if (route === '/api/preview' && method === 'POST') {
        if (!JOBS[body.job]) return json(400, { error: 'Choose a job to preview.' });
        return json(200, { preview: trim(await engine.preview(body.job)) });
      }
      if (route === '/api/apply' && method === 'POST') {
        const run = await engine.apply(String(body.previewId ?? ''), { exclude: Array.isArray(body.exclude) ? body.exclude.slice(0, 100000).map(String) : [] });
        return json(200, { run });
      }
      if (route === '/api/merge' && method === 'POST') {
        if (!body.keep || !Array.isArray(body.merge)) return json(400, { error: 'Say which contact to keep and which to merge into it.' });
        return json(200, { run: await engine.merge(String(body.keep), body.merge.map(String)) });
      }
      if (route === '/api/runs' && method === 'GET') return json(200, { runs: engine.runs.list() });
      let m = /^\/api\/runs\/([a-f0-9]{16})$/.exec(route);
      if (m && method === 'GET') { const r = engine.runs.get(m[1]); return r ? json(200, { run: r }) : json(404, { error: 'No such run.' }); }
      m = /^\/api\/runs\/([a-f0-9]{16})\/undo$/.exec(route);
      if (m && method === 'POST') return json(200, { run: await engine.undo(m[1]) });
      return json(404, { error: 'Not found.' });
    } catch (e) {
      if (e.name === 'HubSpotError' || e.constructor?.name === 'HubSpotError') return json(502, { error: e.message });
      if (/expired|No such|already undone|Choose|merged one group|no job/i.test(e.message)) return json(400, { error: e.message });
      console.error(e);
      return json(500, { error: 'Something went wrong.' });
    }
  };
}

export function nodeAdapter(handle) {
  return async (req) => {
    let body = '';
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_BODY + 1) break; chunks.push(c); }
      body = Buffer.concat(chunks);
    }
    return handle({ method: req.method, url: req.url, headers: req.headers, body, remote: req.socket.remoteAddress });
  };
}
