// A small HubSpot API client for a private app token. It pages through records,
// sends changes in batches of 100 and waits when HubSpot asks it to slow down.
// https://developers.hubspot.com/docs/api/crm/understanding-the-crm

export class HubSpotError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const API = 'https://api.hubapi.com';
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/**
 * @param {{ token: string, fetch?: typeof fetch, wait?: (ms: number) => Promise<void>, maxRetries?: number }} o
 */
export function hubspot({ token, fetch: fetchFn = globalThis.fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), maxRetries = 5 }) {
  if (!token) throw new Error('Spindle needs a HubSpot private app token. Set HUBSPOT_TOKEN.');

  async function request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchFn(`${API}${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30000),
        });
      } catch {
        if (attempt < maxRetries) { await wait(1000 * 2 ** attempt); continue; }
        throw new HubSpotError("HubSpot didn't answer. Check your internet connection and try again.", 0);
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt < maxRetries) {
          const after = Number(res.headers?.get?.('retry-after'));
          await wait(Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * 2 ** attempt);
          continue;
        }
      }
      if (res.status === 204) return null;
      const data = await res.json().catch(() => null);
      if (res.ok || res.status === 207) return data;
      throw new HubSpotError(explain(res.status, data), res.status);
    }
  }

  /** Every record of a type, a page of 100 at a time. */
  async function listAll(objectType, properties, { limit = Infinity } = {}) {
    const out = [];
    let after;
    do {
      const q = new URLSearchParams({ limit: '100', properties: properties.join(','), archived: 'false' });
      if (after) q.set('after', after);
      const page = await request('GET', `/crm/v3/objects/${objectType}?${q}`);
      out.push(...(page?.results ?? []));
      after = page?.paging?.next?.after;
    } while (after && out.length < limit);
    return out.slice(0, limit);
  }

  /** Records changed since a moment, for automatic runs. */
  async function changedSince(objectType, sinceMs, properties) {
    const field = objectType === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate';
    const out = [];
    let after;
    do {
      const page = await request('POST', `/crm/v3/objects/${objectType}/search`, {
        filterGroups: [{ filters: [{ propertyName: field, operator: 'GTE', value: String(sinceMs) }] }],
        sorts: [{ propertyName: field, direction: 'ASCENDING' }],
        properties, limit: 100, ...(after ? { after } : {}),
      });
      out.push(...(page?.results ?? []));
      after = page?.paging?.next?.after;
    } while (after && out.length < 9900); // HubSpot's search stops at 10,000 results
    return out;
  }

  /** Records by ID, with the properties asked for. */
  async function readMany(objectType, ids, properties) {
    const out = [];
    for (const batch of chunks([...new Set(ids.map(String))], 100)) {
      const r = await request('POST', `/crm/v3/objects/${objectType}/batch/read`, { properties, inputs: batch.map((id) => ({ id })) });
      out.push(...(r?.results ?? []));
    }
    return out;
  }

  /** Changes property values; returns the IDs HubSpot refused, with its reasons. */
  async function updateMany(objectType, inputs) {
    const failed = [];
    for (const batch of chunks(inputs, 100)) {
      const r = await request('POST', `/crm/v3/objects/${objectType}/batch/update`, { inputs: batch });
      for (const e of r?.errors ?? []) for (const id of e.context?.ids ?? []) failed.push({ id, reason: e.message });
    }
    return failed;
  }

  /** The companies each contact is linked to. */
  async function linkedCompanies(contactIds) {
    const map = new Map(contactIds.map((id) => [String(id), []]));
    for (const batch of chunks(contactIds, 100)) {
      const r = await request('POST', '/crm/v4/associations/contacts/companies/batch/read', { inputs: batch.map((id) => ({ id: String(id) })) });
      for (const x of r?.results ?? []) map.set(String(x.from.id), (x.to ?? []).map((t) => String(t.toObjectId)));
    }
    return map;
  }

  /** Links contacts to companies with HubSpot's default link type. */
  async function link(pairs) {
    for (const batch of chunks(pairs, 100)) {
      await request('POST', '/crm/v4/associations/contacts/companies/batch/associate/default', { inputs: batch.map((p) => ({ from: { id: String(p.contactId) }, to: { id: String(p.companyId) } })) });
    }
  }

  async function unlink(pairs) {
    for (const batch of chunks(pairs, 100)) {
      await request('POST', '/crm/v4/associations/contacts/companies/batch/archive', { inputs: batch.map((p) => ({ from: { id: String(p.contactId) }, to: [{ id: String(p.companyId) }] })) });
    }
  }

  /** The contacts on won deals, in any pipeline. */
  async function wonDealContacts() {
    const pipelines = await request('GET', '/crm/v3/pipelines/deals');
    const won = new Set();
    for (const p of pipelines?.results ?? []) for (const s of p.stages ?? []) {
      if (String(s.metadata?.isClosed) === 'true' && Number(s.metadata?.probability) === 1) won.add(s.id);
    }
    const deals = (await listAll('deals', ['dealstage'])).filter((d) => won.has(d.properties?.dealstage));
    const ids = new Set();
    for (const batch of chunks(deals.map((d) => d.id), 100)) {
      const r = await request('POST', '/crm/v4/associations/deals/contacts/batch/read', { inputs: batch.map((id) => ({ id: String(id) })) });
      for (const x of r?.results ?? []) for (const t of x.to ?? []) ids.add(String(t.toObjectId));
    }
    return ids;
  }

  /** Merges one contact into another. HubSpot can't undo this. */
  const merge = (keepId, mergeId) => request('POST', '/crm/v3/objects/contacts/merge', { primaryObjectId: String(keepId), objectIdToMerge: String(mergeId) });

  const account = () => request('GET', '/account-info/v3/details');

  return { request, listAll, changedSince, readMany, updateMany, linkedCompanies, link, unlink, wonDealContacts, merge, account };
}

/** HubSpot's error, in words that say what to do. */
export function explain(status, data) {
  const msg = data?.message ? ` HubSpot said: ${data.message}` : '';
  if (status === 401) return "HubSpot didn't accept the token. Copy the access token from your private app again and set HUBSPOT_TOKEN.";
  if (status === 403 || data?.category === 'MISSING_SCOPES') {
    const scopes = [...new Set((data?.errors ?? []).flatMap((e) => e.context?.requiredGranularScopes ?? e.context?.requiredScopes ?? []))];
    return `The private app is missing a permission${scopes.length ? `: add ${scopes.join(', ')} under its Scopes tab` : '. Check its Scopes tab against the list in the README'}.`;
  }
  if (status === 429) return 'HubSpot is asking Spindle to slow down. Try again in a minute.';
  return `HubSpot answered ${status}.${msg}`;
}
