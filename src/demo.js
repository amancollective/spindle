// A pretend HubSpot portal kept in memory, with the usual mess in it. Spindle uses it
// when no token is set, so you can try every job safely, and the tests use it too.

const SAMPLE_CONTACTS = [
  ['JANE', "o'CONNOR", 'jane@brightside.io', '(415)555 0134', '', '12 high st', 'leeds', '', 'lead'],
  ['maria', 'ruiz', ' Maria.Ruiz@Brightside.IO ', '415.555.0199', '', '', '', '', 'lead'],
  ['Sam', 'Lee', 'sam@oakfield.co', '+44 20 7946 0958', '', '', '', '', 'opportunity'],
  ['Sam', 'Lee', 'sam.lee@oakfield.co', '', '07700 900123', '', '', '', 'lead'],
  ['DeShawn', 'McKenzie', 'deshawn@harbor-logistics.com', '4155550101', '', '1600 PENNSYLVANIA AVE NW', 'WASHINGTON', 'dc', 'subscriber'],
  ['priya', 'NAIR', 'priya@gmail.com', '555 0134', '', '', '', '', 'lead'],
  ['Tom', 'Becker', 'tom@sales.northwind.com', '+1 (212) 555-0176', '', '', '', '', 'salesqualifiedlead'],
  ['ANA', 'DA SILVA', 'ana@vela.studio', '', '', '', '', '', 'customer'],
  ['Kofi', 'Mensah', 'kofi@harbor-logistics.com', '', '', '', '', '', 'opportunity'],
  ['lena', 'schmidt', 'lena@oakfield.co', '+49 30 901820', '', '', 'berlin', '', ''],
];
const SAMPLE_COMPANIES = [['Brightside', 'brightside.io'], ['Oakfield', 'https://www.oakfield.co/'], ['Harbor Logistics', 'harbor-logistics.com'], ['Northwind', 'northwind.com'], ['Vela Studio', 'vela.studio'], ['Vela Studio (old)', 'vela.studio']];

export function samplePortal() {
  const t = (i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString();
  const keys = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'address', 'city', 'state', 'lifecyclestage'];
  return {
    contacts: SAMPLE_CONTACTS.map((row, i) => ({ id: String(101 + i), properties: { ...Object.fromEntries(keys.map((k, j) => [k, row[j] || null])), zip: null, createdate: t(i), lastmodifieddate: t(i) } })),
    companies: SAMPLE_COMPANIES.map(([name, domain], i) => ({ id: String(201 + i), properties: { name, domain: domain.startsWith('http') ? null : domain, website: domain.startsWith('http') ? domain : null } })),
    links: [['109', '203']], // Kofi is already linked to Harbor Logistics
    deals: [{ id: '301', properties: { dealstage: 'closedwon' }, contacts: ['101', '107'] }, { id: '302', properties: { dealstage: 'appointmentscheduled' }, contacts: ['103'] }],
  };
}

/** A fake HubSpot client with the same functions as hubspot.js. */
export function demoHubSpot(portal = samplePortal(), { now = () => Date.now() } = {}) {
  const db = structuredClone(portal);
  const links = new Set(db.links.map(([c, co]) => `${c}|${co}`));
  const calls = [];
  const find = (type, id) => db[type].find((r) => r.id === String(id));
  const pick = (r, props) => ({ id: r.id, properties: Object.fromEntries(props.map((p) => [p, r.properties[p] ?? null])) });
  return {
    demo: true,
    calls,
    db,
    account: async () => ({ portalId: 'demo' }),
    listAll: async (type, props) => { calls.push(['listAll', type]); return db[type].map((r) => pick(r, props)); },
    changedSince: async (type, since, props) => db[type].filter((r) => new Date(r.properties.lastmodifieddate).getTime() >= since).map((r) => pick(r, props)),
    readMany: async (type, ids, props) => ids.map((id) => find(type, id)).filter(Boolean).map((r) => pick(r, props)),
    updateMany: async (type, inputs) => {
      calls.push(['updateMany', type, inputs.length]);
      const failed = [];
      for (const { id, properties } of inputs) {
        const r = find(type, id);
        if (!r) { failed.push({ id, reason: 'No such record.' }); continue; }
        for (const [k, v] of Object.entries(properties)) r.properties[k] = v === '' ? null : v;
        r.properties.lastmodifieddate = new Date(now()).toISOString();
      }
      return failed;
    },
    linkedCompanies: async (ids) => new Map(ids.map((id) => [String(id), [...links].filter((l) => l.startsWith(`${id}|`)).map((l) => l.split('|')[1])])),
    link: async (pairs) => { calls.push(['link', pairs.length]); for (const p of pairs) links.add(`${p.contactId}|${p.companyId}`); },
    unlink: async (pairs) => { for (const p of pairs) links.delete(`${p.contactId}|${p.companyId}`); },
    links: () => [...links],
    wonDealContacts: async () => new Set(db.deals.filter((d) => d.properties.dealstage === 'closedwon').flatMap((d) => d.contacts)),
    merge: async (keep, other) => {
      calls.push(['merge', keep, other]);
      if (!find('contacts', keep) || !find('contacts', other)) throw new Error('No such contact.');
      db.contacts = db.contacts.filter((c) => c.id !== String(other));
      return { id: String(keep) };
    },
  };
}
