import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine, cleanSettings } from '../src/engine.js';
import { Runs } from '../src/runs.js';
import { demoHubSpot } from '../src/demo.js';

const setup = () => {
  const hs = demoHubSpot();
  return { hs, engine: new Engine({ hs, runs: new Runs(fs.mkdtempSync(path.join(os.tmpdir(), 'spindle-'))) }) };
};
const prop = (hs, id, p) => hs.db.contacts.find((c) => c.id === id).properties[p];

test('a preview changes nothing; applying it does, and is logged', async () => {
  const { hs, engine } = setup();
  const p = await engine.preview('format');
  assert.equal(prop(hs, '101', 'firstname'), 'JANE');
  assert.ok(!hs.calls.some((c) => c[0] === 'updateMany'));
  const run = await engine.apply(p.id, { exclude: ['101:phone', '106'] });
  assert.equal(prop(hs, '101', 'firstname'), 'Jane');
  assert.equal(prop(hs, '101', 'phone'), '(415)555 0134', 'unticked change left alone');
  assert.equal(prop(hs, '106', 'firstname'), 'priya', 'unticked contact left alone');
  assert.equal(run.changes.length, p.changes.length - 1 - p.changes.filter((c) => c.id === '106').length);
  assert.deepEqual(engine.runs.get(run.id).changes, run.changes);
  await assert.rejects(engine.apply(p.id), /expired/);
});

test("values changed in HubSpot after the preview aren't written over", async () => {
  const { hs, engine } = setup();
  const p = await engine.preview('format');
  hs.db.contacts.find((c) => c.id === '101').properties.firstname = 'Janie';
  const run = await engine.apply(p.id);
  assert.equal(prop(hs, '101', 'firstname'), 'Janie');
  assert.equal(run.stale, 1);
});

test('undo puts back old values, except ones changed since, and removes links', async () => {
  const { hs, engine } = setup();
  const run = await engine.apply((await engine.preview('format')).id);
  const links = await engine.apply((await engine.preview('associate')).id);
  assert.ok(hs.links().includes('101|201'));
  hs.db.contacts.find((c) => c.id === '102').properties.firstname = 'Mariana';
  const undone = await engine.undo(run.id);
  assert.equal(prop(hs, '101', 'firstname'), 'JANE');
  assert.equal(prop(hs, '102', 'firstname'), 'Mariana', "someone's newer edit is kept");
  assert.equal(undone.undone.kept, 1);
  await assert.rejects(engine.undo(run.id), /already undone/);
  await engine.undo(links.id);
  assert.ok(!hs.links().includes('101|201'));
  assert.ok(hs.links().includes('109|203'), 'links that were already there stay');
});

test('lifecycle undo goes back to the old stage', async () => {
  const { hs, engine } = setup();
  const run = await engine.apply((await engine.preview('lifecycle')).id);
  assert.equal(prop(hs, '101', 'lifecyclestage'), 'customer');
  await engine.undo(run.id);
  assert.equal(prop(hs, '101', 'lifecyclestage'), 'lead');
});

test('merging duplicates is logged and refused merges are reported', async () => {
  const { hs, engine } = setup();
  const p = await engine.preview('duplicates');
  const g = p.groups[0];
  await assert.rejects(engine.apply(p.id), /one group at a time/);
  const run = await engine.merge(g.keep, [...g.records.map((r) => r.id), '999']);
  assert.equal(run.merges.length, 1);
  assert.equal(run.failed.length, 1);
  assert.equal(hs.db.contacts.length, 9);
  await assert.rejects(engine.merge('101', ['101']), /at least one other/);
});

test('automatic runs fix only new and changed contacts, when turned on', async () => {
  let clock = Date.parse('2026-12-01T00:00:00Z');
  const hs = demoHubSpot(undefined, { now: () => clock });
  const engine = new Engine({ hs, runs: new Runs(fs.mkdtempSync(path.join(os.tmpdir(), 'spindle-'))), now: () => new Date(clock) });
  assert.deepEqual(await engine.auto(), [], 'off by default');
  engine.saveSettings({ format: { auto: true } });
  engine.runs.saveSettings({ ...engine.runs.settings(), lastAuto: Date.parse('2026-11-05T12:00:00Z') });
  const runs = await engine.auto();
  assert.equal(runs.length, 1);
  assert.ok(runs[0].auto);
  // Contacts last changed before 5 November are left for a preview.
  assert.equal(prop(hs, '101', 'firstname'), 'JANE');
  assert.equal(prop(hs, '106', 'firstname'), 'Priya');
});

test('settings are cleaned', () => {
  const s = cleanSettings({ format: { country: 'gb', phoneFormat: 'weird', names: 0, auto: 'yes' }, other: 1 });
  assert.equal(s.format.country, 'US');
  assert.equal(s.format.phoneFormat, 'international');
  assert.equal(s.format.names, false);
  assert.equal(s.format.auto, true);
  assert.equal(s.other, undefined);
});
