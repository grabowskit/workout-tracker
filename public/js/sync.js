// Sync between IndexedDB and the private data repo.
//
// Pull: list the repo tree, fetch only files whose SHA changed.
// Push: append queued lines to this device's monthly files, then write
// prefs.json / skips.json if there are pending local changes.
// Local changes to prefs and skips are kept as "pending" until pushed, and
// are re-applied on top of whatever the repo has, so a conflict never loses them.
import { db, getMeta, setMeta } from './db.js';

export function defaultPrefs() {
  return { version: 1, exercises: [], settings: { days: 7, newestFirst: true } };
}

/** Local exercise edits win when newer; local settings always win. */
export function applyPendingPrefs(remote, pending) {
  const out = structuredClone(remote || defaultPrefs());
  out.exercises = out.exercises || [];
  for (const ex of Object.values(pending.exercises || {})) {
    const i = out.exercises.findIndex((e) => e.id === ex.id);
    if (i < 0) out.exercises.push(ex);
    else if ((ex.updatedAt || '') >= (out.exercises[i].updatedAt || '')) out.exercises[i] = ex;
  }
  if (pending.settings) out.settings = { ...out.settings, ...pending.settings };
  return out;
}

/** pending: {exId: {day: 'rest' | 'clear' | null}}; null removes the mark. */
export function applyPendingSkips(remote, pending) {
  const out = structuredClone(remote || {});
  for (const [ex, days] of Object.entries(pending || {})) {
    out[ex] = out[ex] || {};
    for (const [day, v] of Object.entries(days)) {
      if (v === null) delete out[ex][day];
      else out[ex][day] = v;
    }
    if (!Object.keys(out[ex]).length) delete out[ex];
  }
  return out;
}

export function parseLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip a damaged line rather than lose the file */
    }
  }
  return out;
}

const isDataFile = (p) => p === 'prefs.json' || p === 'skips.json' || (p.startsWith('entries/') && p.endsWith('.jsonl'));

export class Sync {
  constructor(gh, config, { onStatus, onChange }) {
    this.gh = gh;
    this.branch = config.branch;
    this.device = config.device;
    this.onStatus = onStatus;
    this.onChange = onChange;
    this.timer = null;
    this.running = false;
    this.again = false;
  }

  start() {
    const kick = () => this.run();
    window.addEventListener('focus', kick);
    window.addEventListener('online', kick);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && kick());
    setInterval(() => document.visibilityState === 'visible' && kick(), 5 * 60 * 1000);
    this.run();
  }

  /** Call after any local change: pushes after 5 seconds of quiet. */
  schedule() {
    clearTimeout(this.timer);
    this.status('pending');
    this.timer = setTimeout(() => this.run(), 5000);
  }

  async status(state, message) {
    const queued = (await db.all('outbox')).length;
    const pending = (await this.hasPending()) ? 1 : 0;
    this.onStatus({ state, message, queued: queued + pending, tokenExpires: this.gh.tokenExpires });
  }

  async hasPending() {
    const p = await getMeta('pendingPrefs', null);
    const s = await getMeta('pendingSkips', null);
    return !!(p && (Object.keys(p.exercises || {}).length || p.settings)) || !!(s && Object.keys(s).length);
  }

  async run() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    clearTimeout(this.timer);
    try {
      const work = async () => {
        await this.status('syncing');
        const changed = await this.pull();
        await this.push();
        await this.status('synced');
        if (changed) this.onChange();
      };
      // One syncing tab per browser: two tabs share the same device file.
      if (navigator.locks) await navigator.locks.request('workouts-sync', work);
      else await work();
    } catch (e) {
      if (e.status === 0) await this.status('offline');
      else if (e.status === 401) await this.status('error', 'Token rejected. It may have expired: open Settings to paste a new one.');
      else if (e.status === 403 || e.status === 404) await this.status('error', 'The token can’t write to the data repo. Check its Contents permission is Read and write.');
      else await this.status('error', e.message);
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.run();
      }
    }
  }

  async pull() {
    const tree = await this.gh.tree(this.branch);
    let changed = false;
    for (const item of tree) {
      if (!isDataFile(item.path)) continue;
      const cached = await db.get('files', item.path);
      if (cached && cached.sha === item.sha) continue;
      const text = await this.gh.blob(item.sha);
      await db.put('files', { path: item.path, sha: item.sha, text });
      if (item.path === 'prefs.json') {
        await setMeta('prefs', applyPendingPrefs(JSON.parse(text), await getMeta('pendingPrefs', {})));
      } else if (item.path === 'skips.json') {
        await setMeta('skips', applyPendingSkips(JSON.parse(text), await getMeta('pendingSkips', {})));
      } else {
        await db.putMany('entries', parseLines(text));
      }
      changed = true;
    }
    return changed;
  }

  async push() {
    const outbox = await db.all('outbox');
    const byPath = new Map();
    for (const o of outbox) {
      if (!byPath.has(o.path)) byPath.set(o.path, []);
      byPath.get(o.path).push(o);
    }
    for (const [path, items] of byPath) {
      items.sort((a, b) => (a.id < b.id ? -1 : 1));
      const lines = items.map((o) => o.line).join('\n') + '\n';
      const msg = `Log ${items.length} ${items.length === 1 ? 'entry' : 'entries'} from ${this.device}`;
      await this.putWithRetry(path, (text) => text + lines, msg);
      await db.delMany('outbox', items.map((o) => o.id));
    }
    await this.pushJson('prefs.json', 'pendingPrefs', applyPendingPrefs, 'prefs', 'Update exercises');
    await this.pushJson('skips.json', 'pendingSkips', applyPendingSkips, 'skips', 'Update rest days');
  }

  async pushJson(path, pendingKey, apply, metaKey, message) {
    const pending = await getMeta(pendingKey, null);
    if (!pending || !Object.keys(pending).length) return;
    const snapshot = JSON.stringify(pending);
    const merged = await this.putWithRetry(
      path,
      (text) => JSON.stringify(apply(text ? JSON.parse(text) : null, pending), null, 2) + '\n',
      message
    );
    await setMeta(metaKey, JSON.parse(merged));
    // Clear pending only if nothing new arrived while we were pushing.
    if (JSON.stringify(await getMeta(pendingKey, null)) === snapshot) await setMeta(pendingKey, {});
  }

  /** Write a file built from its current text. On a stale SHA, re-read and rebuild once. */
  async putWithRetry(path, build, message) {
    let cached = await db.get('files', path);
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = build(cached ? cached.text : '');
      try {
        const sha = await this.gh.putFile(path, text, cached?.sha, this.branch, message);
        await db.put('files', { path, sha, text });
        return text;
      } catch (e) {
        if (attempt === 0 && (e.status === 409 || e.status === 422)) {
          const fresh = await this.gh.getFile(path, this.branch);
          cached = fresh ? { path, ...fresh } : null;
          continue;
        }
        throw e;
      }
    }
  }
}
