// The log: every run, with every change and its old value, as JSON files.
//   data/runs/<id>.json
//   data/settings.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const newId = () => crypto.randomBytes(8).toString('hex');

export class Runs {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(path.join(dir, 'runs'), { recursive: true });
  }
  #file(id) {
    if (!/^[a-f0-9]{16}$/.test(String(id))) return null;
    return path.join(this.dir, 'runs', `${id}.json`);
  }
  #write(file, data) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  }
  save(run) { this.#write(this.#file(run.id), run); return run; }
  get(id) {
    const f = this.#file(id);
    try { return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch { return null; }
  }
  /** Newest first, without the full list of changes. */
  list(limit = 200) {
    return fs.readdirSync(path.join(this.dir, 'runs')).filter((f) => /^[a-f0-9]{16}\.json$/.test(f))
      .map((f) => this.get(f.slice(0, 16))).filter(Boolean)
      .sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt)))
      .slice(0, limit)
      .map(({ changes = [], links = [], merges = [], failed = [], ...r }) => ({ ...r, counts: { changes: changes.length, links: links.length, merges: merges.length, failed: failed.length } }));
  }
  settings() {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'settings.json'), 'utf8')); } catch { return {}; }
  }
  saveSettings(s) { this.#write(path.join(this.dir, 'settings.json'), s); return s; }
}
