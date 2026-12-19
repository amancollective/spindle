import test from 'node:test';
import assert from 'node:assert/strict';
import { hubspot, explain, HubSpotError } from '../src/hubspot.js';

function fake(handler) {
  const calls = [];
  const fn = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path: u.pathname + u.search, body, auth: init.headers.Authorization });
    const [status, data, headers = {}] = handler({ method: init.method, path: u.pathname, query: u.searchParams, body }, calls.length);
    return { status, ok: status >= 200 && status < 300, json: async () => data, headers: { get: (k) => headers[k.toLowerCase()] ?? null } };
  };
  fn.calls = calls;
  return fn;
}
const noWait = async () => {};

test('pages through every record with the token', async () => {
  const f = fake(({ query }) => [200, query.get('after') ? { results: [{ id: '3' }] } : { results: [{ id: '1' }, { id: '2' }], paging: { next: { after: 'abc' } } }]);
  const hs = hubspot({ token: 'pat-1', fetch: f, wait: noWait });
  const all = await hs.listAll('contacts', ['email', 'phone']);
  assert.deepEqual(all.map((r) => r.id), ['1', '2', '3']);
  assert.equal(f.calls[0].auth, 'Bearer pat-1');
  assert.match(f.calls[0].path, /^\/crm\/v3\/objects\/contacts\?limit=100&properties=email%2Cphone&archived=false$/);
  assert.match(f.calls[1].path, /after=abc/);
});

test('changes go in batches of 100 and refused ones are reported', async () => {
  const f = fake(({ body }) => [207, { results: [], errors: [{ message: 'Property values were not valid', context: { ids: [body.inputs[0].id] } }] }]);
  const hs = hubspot({ token: 't', fetch: f, wait: noWait });
  const failed = await hs.updateMany('contacts', Array.from({ length: 250 }, (_, i) => ({ id: String(i), properties: { firstname: 'A' } })));
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls.map((c) => c.body.inputs.length), [100, 100, 50]);
  assert.equal(failed.length, 3);
  assert.equal(failed[0].reason, 'Property values were not valid');
});

test('slows down when HubSpot asks, then carries on', async () => {
  const waits = [];
  const f = fake((_, n) => (n === 1 ? [429, { message: 'slow' }, { 'retry-after': '2' }] : [200, { portalId: 42 }]));
  const hs = hubspot({ token: 't', fetch: f, wait: async (ms) => { waits.push(ms); } });
  assert.equal((await hs.account()).portalId, 42);
  assert.deepEqual(waits, [2000]);
});

test('errors say what to do', async () => {
  const hs = hubspot({ token: 't', fetch: fake(() => [401, { message: 'expired' }]), wait: noWait });
  await assert.rejects(hs.account(), (e) => e instanceof HubSpotError && /private app again/.test(e.message));
  assert.match(explain(403, { category: 'MISSING_SCOPES', errors: [{ context: { requiredGranularScopes: ['crm.objects.contacts.write'] } }] }), /add crm\.objects\.contacts\.write under its Scopes tab/);
  assert.match(explain(400, { message: 'Bad thing' }), /HubSpot said: Bad thing/);
  assert.throws(() => hubspot({}), /HUBSPOT_TOKEN/);
});

test('associations, won deals and merges use the right endpoints', async () => {
  const f = fake(({ method, path, body }) => {
    if (path === '/crm/v3/pipelines/deals') return [200, { results: [{ stages: [{ id: 'closedwon', metadata: { isClosed: 'true', probability: '1.0' } }, { id: 'closedlost', metadata: { isClosed: 'true', probability: '0.0' } }, { id: 'won2', metadata: { isClosed: 'true', probability: '1.0' } }] }] }];
    if (path === '/crm/v3/objects/deals') return [200, { results: [{ id: 'd1', properties: { dealstage: 'won2' } }, { id: 'd2', properties: { dealstage: 'closedlost' } }] }];
    if (path === '/crm/v4/associations/deals/contacts/batch/read') return [200, { results: body.inputs.map((x) => ({ from: { id: x.id }, to: [{ toObjectId: 77 }] })) }];
    if (path === '/crm/v4/associations/contacts/companies/batch/read') return [200, { results: [{ from: { id: '1' }, to: [{ toObjectId: 9 }] }] }];
    return [200, {}];
  });
  const hs = hubspot({ token: 't', fetch: f, wait: noWait });
  assert.deepEqual([...await hs.wonDealContacts()], ['77']);
  const map = await hs.linkedCompanies(['1', '2']);
  assert.deepEqual(map.get('1'), ['9']);
  assert.deepEqual(map.get('2'), []);
  await hs.link([{ contactId: '1', companyId: '9' }]);
  await hs.unlink([{ contactId: '1', companyId: '9' }]);
  await hs.merge('1', '2');
  const paths = f.calls.map((c) => `${c.method} ${c.path}`);
  assert.ok(paths.includes('POST /crm/v4/associations/contacts/companies/batch/associate/default'));
  assert.ok(paths.includes('POST /crm/v4/associations/contacts/companies/batch/archive'));
  assert.ok(paths.includes('POST /crm/v3/objects/contacts/merge'));
  assert.deepEqual(f.calls.at(-1).body, { primaryObjectId: '1', objectIdToMerge: '2' });
});
