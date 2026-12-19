// Spindle's page: choose a job, preview it, apply it, and undo from the log.
const $ = (s) => document.querySelector(s);
const state = { jobs: {}, settings: {}, preview: null, demo: false };
const COUNTRIES = [['US', 'United States'], ['CA', 'Canada'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['AU', 'Australia'], ['NZ', 'New Zealand'], ['IN', 'India'], ['SG', 'Singapore'], ['ZA', 'South Africa'], ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['IT', 'Italy'], ['NL', 'Netherlands'], ['SE', 'Sweden'], ['AE', 'United Arab Emirates'], ['BR', 'Brazil'], ['MX', 'Mexico']];
const FIELD = { firstname: 'First name', lastname: 'Last name', email: 'Email', phone: 'Phone', mobilephone: 'Mobile', address: 'Street', city: 'City', state: 'State', zip: 'Postcode', lifecyclestage: 'Lifecycle stage' };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
  return e;
}
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, { method, headers: { Accept: 'application/json', ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-Spindle': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
  return data;
}
const n = (x, one, many = `${one}s`) => `${x.toLocaleString()} ${x === 1 ? one : many}`;
const shown = (v) => (v == null || v === '' ? '(empty)' : String(v));

// ---------- jobs ----------
function renderJobs() {
  const s = state.settings;
  const f = s.format;
  const save = async () => {
    try { state.settings = (await api('/settings', { method: 'PUT', body: { settings: state.settings } })).settings; } catch (e) { toast(e.message); }
  };
  const check = (obj, key, text) => el('label', {}, el('input', { type: 'checkbox', checked: obj[key], onchange: (e) => { obj[key] = e.target.checked; save(); } }), text);
  const auto = (job) => el('label', { class: 'auto' }, el('input', { type: 'checkbox', checked: s[job].auto, onchange: (e) => {
    if (e.target.checked && !window.confirm(`Run "${state.jobs[job].name}" on its own, on new and changed contacts, without a preview? Every automatic run is in the log and can be undone.`)) { e.target.checked = false; return; }
    s[job].auto = e.target.checked; save();
  } }), 'Run on its own for new and changed contacts');
  const opts = {
    format: el('div', { class: 'opts' },
      check(f, 'names', 'Name casing'), check(f, 'emails', 'Email addresses'), check(f, 'phones', 'Phone numbers'), check(f, 'addresses', 'Addresses'),
      el('label', {}, 'Numbers without a country code are in', el('select', { 'aria-label': 'Default country for phone numbers', onchange: (e) => { f.country = e.target.value; save(); } }, COUNTRIES.map(([c, name]) => el('option', { value: c, selected: c === f.country, text: name })))),
      el('label', {}, 'Format', el('select', { 'aria-label': 'Phone number format', onchange: (e) => { f.phoneFormat = e.target.value; save(); } },
        el('option', { value: 'international', selected: f.phoneFormat === 'international', text: '+1 415 555 0134' }), el('option', { value: 'e164', selected: f.phoneFormat === 'e164', text: '+14155550134' }))),
      auto('format')),
    associate: el('div', { class: 'opts' }, auto('associate')),
    lifecycle: null,
    duplicates: null,
  };
  $('#jobs').replaceChildren(...Object.entries(state.jobs).map(([id, j]) => el('article', { class: 'job' },
    el('h3', { text: j.name }), el('p', { text: j.about }), opts[id], el('div', { class: 'grow' }),
    el('button', { type: 'button', class: 'btn primary', text: id === 'duplicates' ? 'Find duplicates' : 'Preview changes', onclick: (e) => preview(id, e.target) }))));
}

async function preview(job, button) {
  button.disabled = true;
  const label = button.textContent;
  button.textContent = 'Reading contacts…';
  try {
    state.preview = (await api('/preview', { method: 'POST', body: { job } })).preview;
    renderPreview();
  } catch (e) {
    toast(e.message);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function renderPreview() {
  const p = state.preview;
  const j = state.jobs[p.job];
  $('#preview').hidden = false;
  $('#preview-title').textContent = `Preview: ${j.name}`;
  const c = p.counts;
  const body = [];
  if (p.job === 'duplicates') {
    $('#preview-summary').textContent = c.groups ? `${n(c.groups, 'group')} of possible duplicates in ${n(p.scanned, 'contact')}. Check each group, pick the one to keep, and merge.` : `No duplicates found in ${n(p.scanned, 'contact')}.`;
    body.push(...p.groups.map(groupCard));
    $('#apply-row').hidden = true;
  } else {
    const what = p.job === 'associate' ? n(c.links, 'contact') + ' to link to a company' : `${n(c.changes, 'change')} on ${n(c.records, 'contact')}`;
    $('#preview-summary').textContent = c.changes || c.links ? `${what}, out of ${n(p.scanned, 'contact')} read. Untick anything you want to leave as it is.` : `Nothing to change in ${n(p.scanned, 'contact')}.`;
    if (p.changes.length) body.push(el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, el('span', { class: 'sr', text: 'Include' })), el('th', { text: 'Contact' }), el('th', { text: 'Field' }), el('th', { text: 'Now' }), el('th', { text: 'After' }))),
      el('tbody', {}, p.changes.map((x) => el('tr', {}, el('td', {}, el('input', { type: 'checkbox', checked: true, 'data-key': `${x.id}:${x.property}`, 'aria-label': `Change ${FIELD[x.property] || x.property} for ${x.label}`, onchange: updateApply })), el('td', { text: x.label }), el('td', { text: FIELD[x.property] || x.property }), el('td', { class: 'val old', text: shown(x.before) }), el('td', { class: 'val new', text: shown(x.after) })))))));
    if (p.links.length) body.push(el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}), el('th', { text: 'Contact' }), el('th', { text: 'Link to company' }))),
      el('tbody', {}, p.links.map((x) => el('tr', {}, el('td', {}, el('input', { type: 'checkbox', checked: true, 'data-key': x.contactId, 'aria-label': `Link ${x.label} to ${x.company}`, onchange: updateApply })), el('td', { text: x.label }), el('td', { class: 'val new', text: x.company })))))));
    if ((c.changes > p.changes.length) || (c.links > p.links.length)) body.push(el('p', { class: 'muted small', text: `Showing the first ${Math.max(p.changes.length, p.links.length)}. Applying includes all of them.` }));
    $('#apply-row').hidden = !(c.changes || c.links);
  }
  if (p.skipped.length) body.push(el('details', { class: 'skipped' }, el('summary', { text: `${n(c.skipped, 'record')} left alone, and why` }), el('ul', {}, p.skipped.map((s) => el('li', {}, el('b', { text: s.label }), s.property ? ` (${FIELD[s.property] || s.property}: ${s.value}) ` : ' ', s.reason)))));
  $('#preview-body').replaceChildren(...body);
  updateApply();
  $('#preview').focus();
  $('#preview').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function excluded() { return [...document.querySelectorAll('#preview-body input[data-key]')].filter((i) => !i.checked).map((i) => i.dataset.key); }
function updateApply() {
  const p = state.preview;
  if (!p || p.job === 'duplicates') return;
  const left = (p.job === 'associate' ? p.counts.links : p.counts.changes) - excluded().length;
  $('#apply').textContent = p.job === 'associate' ? `Link ${n(left, 'contact')}` : `Apply ${n(left, 'change')}`;
  $('#apply').disabled = left <= 0;
  $('#apply-note').textContent = 'Values changed in HubSpot since this preview are skipped. You can undo the run from the log.';
}

async function apply() {
  const p = state.preview;
  const what = $('#apply').textContent.replace(/^Apply /, '').replace(/^Link /, 'links for ');
  if (!window.confirm(`${state.demo ? 'In the pretend portal: w' : 'W'}rite ${what} to HubSpot now? You can undo it from the log.`)) return;
  $('#apply').disabled = true;
  try {
    const { run } = await api('/apply', { method: 'POST', body: { previewId: p.id, exclude: excluded() } });
    $('#preview').hidden = true;
    state.preview = null;
    toast(`Done: ${n(run.changes.length, 'change')}${run.links.length ? `, ${n(run.links.length, 'link')}` : ''}.${run.stale ? ` ${n(run.stale, 'value')} had changed since the preview and ${run.stale === 1 ? 'was' : 'were'} left alone.` : ''}${run.failed.length ? ` HubSpot refused ${run.failed.length}; see the log.` : ''}`);
    loadRuns();
  } catch (e) {
    toast(e.message);
    $('#apply').disabled = false;
  }
}

function groupCard(g) {
  const name = `keep-${g.key}`;
  const wrap = el('div', { class: 'group' }, el('h4', { text: `${g.reason}: ${g.records[0].label}` }));
  const rows = g.records.map((r) => el('div', { class: 'rec' },
    el('input', { type: 'radio', name, value: r.id, checked: r.id === g.keep, 'aria-label': `Keep ${r.label}` }),
    el('span', {}, `${r.label} `, el('span', { class: 'val', text: [r.email, r.phone].filter(Boolean).join(' · ') })),
    el('span', { class: 'val', text: r.updated ? `updated ${new Date(r.updated).toLocaleDateString()}` : '' })));
  const btn = el('button', { type: 'button', class: 'btn danger', text: 'Merge into the one ticked' });
  btn.addEventListener('click', async () => {
    const keep = wrap.querySelector(`input[type=radio]:checked`).value;
    const others = g.records.map((r) => r.id).filter((id) => id !== keep);
    const keepLabel = g.records.find((r) => r.id === keep).label;
    if (!window.confirm(`Merge ${n(others.length, 'contact')} into ${keepLabel} (ID ${keep})? HubSpot can't undo a merge.`)) return;
    btn.disabled = true;
    try {
      const { run } = await api('/merge', { method: 'POST', body: { keep, merge: others } });
      wrap.replaceChildren(el('p', { text: run.failed.length ? `Merged ${run.merges.length}; HubSpot refused ${run.failed.length}: ${run.failed[0].reason}` : `Merged into ${keepLabel}.` }));
      loadRuns();
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
    }
  });
  wrap.append(...rows, el('div', { class: 'row' }, btn, el('span', { class: 'muted small', text: 'HubSpot decides which values the merged contact keeps.' })));
  return wrap;
}

// ---------- log ----------
let loading = 0;
async function loadRuns() {
  const mine = ++loading;
  const { runs } = await api('/runs');
  if (mine !== loading) return; // a newer load is on its way
  $('#runs').replaceChildren(...(runs.length ? runs.map(runCard) : [el('li', { class: 'muted', text: 'Nothing has run yet.' })]));
}
function runCard(r) {
  const job = state.jobs[r.job]?.name || r.job;
  const parts = [];
  if (r.counts.changes) parts.push(n(r.counts.changes, 'change'));
  if (r.counts.links) parts.push(n(r.counts.links, 'link'));
  if (r.counts.merges) parts.push(n(r.counts.merges, 'merge'));
  if (r.counts.failed) parts.push(`${r.counts.failed} refused`);
  const undoable = (r.counts.changes || r.counts.links) && !r.undone;
  const li = el('li', { class: 'run' }, el('div', { class: 'line' },
    el('span', { class: 'when', text: new Date(r.finishedAt).toLocaleString() }),
    el('b', { text: job }), r.auto ? el('span', { class: 'tag', text: 'automatic' }) : null,
    el('span', { class: 'grow', text: parts.join(' · ') || 'No changes' }),
    r.undone ? el('span', { class: 'tag', text: `undone: ${r.undone.restored} put back${r.undone.kept ? `, ${r.undone.kept} changed since and kept` : ''}` }) : null,
    el('button', { type: 'button', class: 'btn ghost', text: 'Details', onclick: () => details(r.id, li) }),
    undoable ? el('button', { type: 'button', class: 'btn', text: 'Undo', onclick: async (e) => {
      if (!window.confirm(`Undo this run of "${job}"? Old values are put back where nobody has changed them since${r.counts.links ? ', and its links are removed' : ''}.`)) return;
      e.target.disabled = true;
      try { const { run } = await api(`/runs/${r.id}/undo`, { method: 'POST' }); toast(`Put back ${n(run.undone.restored, 'value')}${run.undone.unlinked ? ` and removed ${n(run.undone.unlinked, 'link')}` : ''}.`); loadRuns(); } catch (err) { toast(err.message); e.target.disabled = false; }
    } }) : null));
  return li;
}
async function details(id, li) {
  const open = li.querySelector('.scroll');
  if (open) { open.remove(); return; }
  const { run } = await api(`/runs/${id}`);
  const rows = [
    ...run.changes.map((x) => el('tr', {}, el('td', { text: x.label }), el('td', { text: FIELD[x.property] || x.property }), el('td', { class: 'val old', text: shown(x.before) }), el('td', { class: 'val new', text: shown(x.after) }))),
    ...run.links.map((x) => el('tr', {}, el('td', { text: x.label }), el('td', { text: 'Company' }), el('td', {}), el('td', { class: 'val new', text: x.company }))),
    ...run.merges.map((x) => el('tr', {}, el('td', { text: `Contact ${x.merged}` }), el('td', { text: 'Merged into' }), el('td', {}), el('td', { class: 'val', text: `Contact ${x.keep}` }))),
    ...run.failed.map((x) => el('tr', {}, el('td', { text: `Contact ${x.id}` }), el('td', { text: 'Refused' }), el('td', { colspan: 2, text: x.reason }))),
  ];
  li.append(el('div', { class: 'scroll' }, el('table', {}, el('tbody', {}, rows))));
}

// ---------- start ----------
function showTab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.toggleAttribute('aria-current', b.dataset.tab === name);
  $('#tab-jobs').hidden = name !== 'jobs';
  $('#tab-log').hidden = name !== 'log';
  if (name === 'log') loadRuns().catch((e) => toast(e.message));
}

async function start() {
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));
  $('#close-preview').addEventListener('click', () => { $('#preview').hidden = true; state.preview = null; });
  $('#apply').addEventListener('click', apply);
  try {
    const s = await api('/status');
    Object.assign(state, { jobs: s.jobs, settings: s.settings, demo: s.demo });
    $('#demo').hidden = !s.demo;
    const pill = $('#portal');
    if (s.problem) { pill.textContent = 'Not connected'; pill.className = 'pill bad'; $('#problem').textContent = s.problem; $('#problem').hidden = false; }
    else { pill.textContent = s.demo ? 'Pretend portal' : s.portal ? `Portal ${s.portal}` : 'Connected'; pill.className = 'pill ok'; }
    renderJobs();
  } catch (e) {
    $('#problem').textContent = e.message;
    $('#problem').hidden = false;
  }
}
start();
