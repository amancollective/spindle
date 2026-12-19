import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHandler } from '../src/handler.js';
import { createServer, staticFile } from '../server.mjs';
import { Engine } from '../src/engine.js';
import { Runs } from '../src/runs.js';
import { demoHubSpot } from '../src/demo.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'spindle-'));
function setup(o = {}) {
  const engine = new Engine({ hs: demoHubSpot(), runs: new Runs(tmp()) });
  const h = createHandler({ engine, ...o });
  return (method, url, { body, headers = {}, remote = '127.0.0.1' } = {}) => h({ method, url, headers: { ...(method !== 'GET' ? { 'x-spindle': '1' } : {}), ...headers }, body: body ? JSON.stringify(body) : '', remote });
}
const json = (r) => JSON.parse(r.body);

test('only this computer, or someone with the password, can use it', async () => {
  const open = setup();
  assert.equal((await open('GET', '/api/status')).status, 200);
  assert.equal((await open('GET', '/api/status', { remote: '10.1.1.1' })).status, 401);
  const locked = setup({ password: 'pw' });
  assert.equal((await locked('GET', '/api/status', { remote: '10.1.1.1' })).status, 401);
  assert.equal((await locked('GET', '/api/status', { remote: '10.1.1.1', headers: { authorization: `Basic ${Buffer.from('x:pw').toString('base64')}` } })).status, 200);
});

test('writes need the header only the page sends', async () => {
  const call = setup();
  assert.equal((await call('POST', '/api/preview', { body: { job: 'format' }, headers: { 'x-spindle': '' } })).status, 403);
});

test('preview, apply, log and undo over HTTP', async () => {
  const call = setup();
  const status = json(await call('GET', '/api/status'));
  assert.equal(status.demo, true);
  assert.equal(Object.keys(status.jobs).length, 4);
  assert.equal((await call('POST', '/api/preview', { body: { job: 'nope' } })).status, 400);
  const { preview } = json(await call('POST', '/api/preview', { body: { job: 'format' } }));
  assert.equal(preview.counts.changes, preview.changes.length);
  const { run } = json(await call('POST', '/api/apply', { body: { previewId: preview.id } }));
  assert.equal(run.changes.length, preview.counts.changes);
  const { runs } = json(await call('GET', '/api/runs'));
  assert.equal(runs[0].counts.changes, run.changes.length);
  assert.equal(runs[0].changes, undefined, 'the list is a summary');
  assert.equal(json(await call('POST', `/api/runs/${run.id}/undo`)).run.undone.restored, run.changes.length);
  assert.equal((await call('POST', `/api/runs/${run.id}/undo`)).status, 400);
  assert.equal((await call('POST', '/api/apply', { body: { previewId: 'gone' } })).status, 400);
  assert.equal((await call('POST', '/api/merge', { body: {} })).status, 400);
  const saved = json(await call('PUT', '/api/settings', { body: { settings: { format: { country: 'GB' } } } }));
  assert.equal(saved.settings.format.country, 'GB');
});

test('only the app files are served', async () => {
  assert.match(staticFile('/'), /site\/app\/index\.html$/);
  assert.match(staticFile('/fonts/hanken-grotesk.woff2'), /site\/fonts\//);
  for (const bad of ['/../server.mjs', '/%2e%2e/package.json', '/.env', '/%E0%A4%A']) assert.equal(staticFile(bad), null, bad);
  const server = createServer({ env: {}, dataDir: tmp() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/server.mjs`)).status, 404);
  } finally {
    server.close();
  }
});
