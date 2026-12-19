// Each cleanup job as a plan: the exact changes it would make, worked out from the
// records alone. Nothing here talks to HubSpot, so every plan can be previewed and
// tested before anything is written.
import { fixName, fixEmail, fixPhone, fixAddress, fixCode, emailDomain, bareDomain, FREE_DOMAINS } from './fix.js';

export const JOBS = {
  format: { name: 'Tidy contact details', about: 'Name casing, email addresses, phone numbers in one format, and addresses.' },
  associate: { name: 'Link contacts to companies', about: "Contacts with no company are linked to the company whose domain matches their work email." },
  lifecycle: { name: 'Mark customers from won deals', about: "Contacts on a won deal become customers. Stages only move forward; a contact who's already further on is left alone." },
  duplicates: { name: 'Find duplicate contacts', about: 'Contacts with the same email, the same name and phone number, or the same name at the same work domain. You choose which to merge.' },
};

/** The contact properties each job reads. */
export const CONTACT_PROPERTIES = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'address', 'city', 'state', 'zip', 'lifecyclestage', 'createdate', 'lastmodifieddate'];

export const label = (c) => {
  const p = c.properties ?? {};
  return [p.firstname, p.lastname].filter(Boolean).join(' ').trim() || p.email || `Contact ${c.id}`;
};

/**
 * @param {{ names?: boolean, emails?: boolean, phones?: boolean, addresses?: boolean, country?: string, phoneFormat?: 'international'|'e164' }} s
 */
export function planFormat(contacts, s = {}) {
  const o = { names: true, emails: true, phones: true, addresses: true, country: 'US', phoneFormat: 'international', ...s };
  const changes = [], skipped = [];
  for (const c of contacts) {
    const p = c.properties ?? {};
    const add = (property, after) => {
      const before = p[property] ?? '';
      if (after !== before && !(after === '' && before == null)) changes.push({ objectType: 'contacts', id: c.id, label: label(c), property, before, after });
    };
    if (o.names) for (const prop of ['firstname', 'lastname']) if (p[prop]) add(prop, fixName(p[prop], { lastName: prop === 'lastname' }));
    if (o.emails && p.email) add('email', fixEmail(p.email));
    if (o.phones) for (const prop of ['phone', 'mobilephone']) {
      if (!p[prop]) continue;
      const fixed = fixPhone(p[prop], { country: o.country, format: o.phoneFormat });
      if (fixed === null) skipped.push({ id: c.id, label: label(c), property: prop, value: p[prop], reason: `Not a phone number Spindle can read for ${o.country}. Add the country code, like +44.` });
      else add(prop, fixed);
    }
    if (o.addresses) {
      for (const prop of ['address', 'city']) if (p[prop]) add(prop, fixAddress(p[prop]));
      for (const prop of ['state', 'zip']) if (p[prop]) add(prop, fixCode(p[prop]));
    }
  }
  return { changes, skipped };
}

/**
 * @param {object[]} contacts
 * @param {object[]} companies  with properties.domain (or website)
 * @param {Map<string, string[]>} linked  contact ID to the company IDs it's already linked to
 */
export function planAssociate(contacts, companies, linked) {
  const byDomain = new Map();
  for (const co of companies) {
    for (const d of new Set([bareDomain(co.properties?.domain), bareDomain(co.properties?.website)].filter(Boolean))) {
      if (!byDomain.has(d)) byDomain.set(d, []);
      byDomain.get(d).push(co);
    }
  }
  const links = [], skipped = [];
  for (const c of contacts) {
    if ((linked.get(String(c.id)) ?? []).length) continue;
    const d = emailDomain(c.properties?.email);
    if (!d || FREE_DOMAINS.has(d)) continue;
    // A contact at sales.acme.com belongs to acme.com when there's no closer match.
    let match = byDomain.get(d);
    for (let parts = d.split('.'); !match && parts.length > 2; parts = parts.slice(1)) match = byDomain.get(parts.slice(1).join('.'));
    if (!match) continue;
    if (match.length > 1) { skipped.push({ id: c.id, label: label(c), reason: `${match.length} companies use ${d}: ${match.map((m) => m.properties?.name || m.id).join(', ')}. Merge them in HubSpot or link this contact by hand.` }); continue; }
    links.push({ contactId: String(c.id), companyId: String(match[0].id), label: label(c), company: match[0].properties?.name || bareDomain(match[0].properties?.domain) });
  }
  return { links, skipped };
}

export const STAGES = ['subscriber', 'lead', 'marketingqualifiedlead', 'salesqualifiedlead', 'opportunity', 'customer', 'evangelist'];

/** Contacts on won deals become customers; stages never move backwards. */
export function planLifecycle(contacts, wonContactIds) {
  const changes = [], skipped = [];
  const target = STAGES.indexOf('customer');
  for (const c of contacts) {
    if (!wonContactIds.has(String(c.id))) continue;
    const now = c.properties?.lifecyclestage ?? '';
    const at = STAGES.indexOf(now);
    if (now && at < 0) { skipped.push({ id: c.id, label: label(c), reason: `Its stage is "${now}", a custom stage Spindle leaves alone.` }); continue; }
    if (at >= target) continue;
    changes.push({ objectType: 'contacts', id: c.id, label: label(c), property: 'lifecyclestage', before: now, after: 'customer' });
  }
  return { changes, skipped };
}

const digits = (s) => String(s ?? '').replace(/\D/g, '').slice(-10);

/**
 * Groups of contacts that look like the same person. The most recently updated one
 * is suggested to keep; HubSpot decides which values survive when they're merged.
 */
export function findDuplicates(contacts) {
  const groups = new Map();
  const put = (key, reason, c) => {
    if (!groups.has(key)) groups.set(key, { key, reason, records: [] });
    const g = groups.get(key);
    if (!g.records.some((r) => r.id === String(c.id))) g.records.push({ id: String(c.id), label: label(c), email: c.properties?.email ?? '', phone: c.properties?.phone ?? '', updated: c.properties?.lastmodifieddate ?? c.updatedAt ?? '' });
  };
  for (const c of contacts) {
    const p = c.properties ?? {};
    const email = String(p.email ?? '').trim().toLowerCase();
    if (email) put(`email:${email}`, 'Same email address', c);
    const name = `${String(p.firstname ?? '').trim().toLowerCase()} ${String(p.lastname ?? '').trim().toLowerCase()}`.trim();
    const phone = digits(p.phone || p.mobilephone);
    if (name.includes(' ') && phone.length >= 7) put(`namephone:${name}|${phone}`, 'Same name and phone number', c);
    const domain = emailDomain(email);
    if (name.includes(' ') && domain && !FREE_DOMAINS.has(domain)) put(`namedomain:${name}|${domain}`, `Same name, both at ${domain}`, c);
  }
  // A pair found by email and again by name and phone is one group, not two.
  const seen = new Set();
  const out = [];
  for (const g of [...groups.values()].filter((x) => x.records.length > 1)) {
    const ids = g.records.map((r) => r.id).sort().join(',');
    if (seen.has(ids)) continue;
    seen.add(ids);
    g.records.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    out.push({ ...g, keep: g.records[0].id });
  }
  return out;
}
