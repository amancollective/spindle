// Previews a job, applies a preview, and undoes a run.
import { CONTACT_PROPERTIES, planFormat, planAssociate, planLifecycle, findDuplicates, label, STAGES } from './jobs.js';
import { newId } from './runs.js';

export const DEFAULT_SETTINGS = {
  format: { names: true, emails: true, phones: true, addresses: true, country: 'US', phoneFormat: 'international', auto: false },
  associate: { auto: false },
  lifecycle: {},
  duplicates: {},
};

/** Fills in missing settings and drops anything unknown. */
export function cleanSettings(input = {}) {
  const f = { ...DEFAULT_SETTINGS.format, ...(input.format ?? {}) };
  return {
    format: {
      names: Boolean(f.names), emails: Boolean(f.emails), phones: Boolean(f.phones), addresses: Boolean(f.addresses),
      country: /^[A-Z]{2}$/.test(String(f.country)) ? String(f.country) : 'US',
      phoneFormat: f.phoneFormat === 'e164' ? 'e164' : 'international',
      auto: Boolean(f.auto),
    },
    associate: { auto: Boolean(input.associate?.auto) },
    lifecycle: {},
    duplicates: {},
  };
}

export class Engine {
  /** @param {{ hs: object, runs: import('./runs.js').Runs, now?: () => Date }} o */
  constructor({ hs, runs, now = () => new Date() }) {
    Object.assign(this, { hs, runs, now });
    this.previews = new Map();
  }

  settings() { return cleanSettings(this.runs.settings().jobs); }
  saveSettings(jobs) {
    const s = this.runs.settings();
    return this.runs.saveSettings({ ...s, jobs: cleanSettings(jobs) }).jobs;
  }

  /** Works out what a job would change. Nothing is written. */
  async preview(job, { contacts: given } = {}) {
    const settings = this.settings();
    const contacts = given ?? await this.hs.listAll('contacts', CONTACT_PROPERTIES);
    let plan;
    if (job === 'format') plan = planFormat(contacts, settings.format);
    else if (job === 'associate') {
      const companies = await this.hs.listAll('companies', ['name', 'domain', 'website']);
      const linked = await this.hs.linkedCompanies(contacts.map((c) => c.id));
      plan = planAssociate(contacts, companies, linked);
    } else if (job === 'lifecycle') plan = planLifecycle(contacts, await this.hs.wonDealContacts());
    else if (job === 'duplicates') plan = { groups: findDuplicates(contacts) };
    else throw new Error('There is no job with that name.');
    const preview = { id: newId(), job, createdAt: this.now().toISOString(), scanned: contacts.length, changes: [], links: [], groups: [], skipped: [], ...plan };
    this.previews.set(preview.id, preview);
    for (const [id, p] of this.previews) if (this.now() - new Date(p.createdAt) > 60 * 60 * 1000) this.previews.delete(id);
    return preview;
  }

  /**
   * Writes a preview to HubSpot and logs it. Records changed in HubSpot since the
   * preview are left alone, so Spindle never writes over someone's newer edit.
   * @param {{ exclude?: string[], auto?: boolean }} o  exclude: change keys ("id:property") or contact IDs to leave out
   */
  async apply(previewId, { exclude = [], auto = false } = {}) {
    const p = this.previews.get(previewId);
    if (!p) throw new Error('That preview has expired. Run the preview again.');
    if (p.job === 'duplicates') throw new Error('Duplicates are merged one group at a time.');
    const skip = new Set(exclude.map(String));
    const run = { id: newId(), job: p.job, auto, startedAt: this.now().toISOString(), scanned: p.scanned, changes: [], links: [], merges: [], failed: [], stale: 0 };

    const changes = p.changes.filter((c) => !skip.has(String(c.id)) && !skip.has(`${c.id}:${c.property}`));
    if (changes.length) {
      // Check each record still has the value the preview saw.
      const current = new Map((await this.hs.readMany('contacts', changes.map((c) => c.id), [...new Set(changes.map((c) => c.property))])).map((r) => [String(r.id), r.properties ?? {}]));
      const fresh = changes.filter((c) => (current.get(String(c.id))?.[c.property] ?? '') === (c.before ?? ''));
      run.stale = changes.length - fresh.length;
      const byId = new Map();
      for (const c of fresh) byId.set(String(c.id), { ...(byId.get(String(c.id)) ?? {}), [c.property]: c.after });
      const failed = await this.hs.updateMany('contacts', [...byId].map(([id, properties]) => ({ id, properties })));
      const bad = new Set(failed.map((f) => String(f.id)));
      run.changes = fresh.filter((c) => !bad.has(String(c.id)));
      run.failed.push(...failed);
    }
    const links = p.links.filter((l) => !skip.has(l.contactId));
    if (links.length) {
      await this.hs.link(links);
      run.links = links;
    }
    run.finishedAt = this.now().toISOString();
    this.previews.delete(previewId);
    return this.runs.save(run);
  }

  /** Merges contacts into the one to keep. HubSpot can't undo a merge, so it's logged but not undoable. */
  async merge(keepId, mergeIds) {
    const ids = [...new Set(mergeIds.map(String))].filter((id) => id !== String(keepId));
    if (!ids.length) throw new Error('Choose at least one other contact to merge.');
    const run = { id: newId(), job: 'duplicates', auto: false, startedAt: this.now().toISOString(), changes: [], links: [], merges: [], failed: [] };
    for (const id of ids) {
      try {
        await this.hs.merge(keepId, id);
        run.merges.push({ keep: String(keepId), merged: id });
      } catch (e) {
        run.failed.push({ id, reason: e.message });
      }
    }
    run.finishedAt = this.now().toISOString();
    return this.runs.save(run);
  }

  /**
   * Puts back what a run changed, where nobody has changed it again since.
   * Links it made are removed. Merges can't be undone.
   */
  async undo(runId) {
    const run = this.runs.get(runId);
    if (!run) throw new Error('No such run.');
    if (run.undone) throw new Error('This run was already undone.');
    let restored = 0, kept = 0;
    if (run.changes.length) {
      const current = new Map((await this.hs.readMany('contacts', run.changes.map((c) => c.id), [...new Set(run.changes.map((c) => c.property))])).map((r) => [String(r.id), r.properties ?? {}]));
      const back = run.changes.filter((c) => (current.get(String(c.id))?.[c.property] ?? '') === c.after);
      kept = run.changes.length - back.length;
      // HubSpot won't move a lifecycle stage backwards directly: clear it first, then set the old one.
      const backwards = back.filter((c) => c.property === 'lifecyclestage' && STAGES.indexOf(c.before) < STAGES.indexOf(c.after));
      if (backwards.length) await this.hs.updateMany('contacts', backwards.map((c) => ({ id: String(c.id), properties: { lifecyclestage: '' } })));
      const byId = new Map();
      for (const c of back) byId.set(String(c.id), { ...(byId.get(String(c.id)) ?? {}), [c.property]: c.before ?? '' });
      const failed = await this.hs.updateMany('contacts', [...byId].map(([id, properties]) => ({ id, properties })));
      restored = back.length - failed.length;
    }
    if (run.links.length) await this.hs.unlink(run.links);
    run.undone = { at: this.now().toISOString(), restored, kept, unlinked: run.links.length, merges: run.merges.length };
    return this.runs.save(run);
  }

  /** Runs the jobs set to automatic on contacts changed since the last check. */
  async auto() {
    const s = this.runs.settings();
    const jobs = cleanSettings(s.jobs);
    const on = ['format', 'associate'].filter((j) => jobs[j].auto);
    const since = s.lastAuto ?? this.now().getTime() - 60 * 60 * 1000;
    const startedAt = this.now().getTime();
    if (!on.length) return [];
    const contacts = await this.hs.changedSince('contacts', since - 60 * 1000, [...new Set([...['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'address', 'city', 'state', 'zip', 'lifecyclestage']])]);
    const runs = [];
    for (const job of on) {
      if (!contacts.length) break;
      const p = await this.preview(job, { contacts });
      if (p.changes.length || p.links.length) runs.push(await this.apply(p.id, { auto: true }));
      else this.previews.delete(p.id);
    }
    this.runs.saveSettings({ ...this.runs.settings(), lastAuto: startedAt });
    return runs;
  }
}

export { label };
