// Workouts: a Loop-style daily rep tracker.
// Data lives in a private GitHub repo; this browser keeps a copy in IndexedDB.
import { h, svg, dayKey, addDays, parseDay, localIso, ulid, download } from './util.js';
import { db, getMeta, setMeta, wipe } from './db.js';
import { GitHub } from './github.js';
import { Sync, defaultPrefs, applyPendingPrefs } from './sync.js';
import * as model from './model.js';
import { renderDetailView } from './detail.js';

const PALETTE = ['#D32F2F', '#E64A19', '#F57C00', '#FF8F00', '#AFB42B', '#7CB342', '#388E3C', '#00897B',
  '#00ACC1', '#039BE5', '#1976D2', '#303F9F', '#5E35B1', '#8E24AA', '#D81B60', '#5D4037', '#757575'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];

const S = {
  config: null,
  prefs: defaultPrefs(),
  skips: {},
  idx: model.buildIndex([]),
  today: dayKey(),
  sync: null,
  status: { state: 'local', queued: 0 },
  pop: null, // {exId, day} while the log popover is open
};

const root = document.getElementById('app');
const bc = 'BroadcastChannel' in self ? new BroadcastChannel('workouts') : null;
bc && (bc.onmessage = async () => { await load(); render(); });

// ---------- state ----------

async function load() {
  S.prefs = await getMeta('prefs', defaultPrefs());
  S.skips = await getMeta('skips', {});
  S.idx = model.buildIndex(await db.all('entries'));
  S.today = dayKey();
}

const exercises = () => S.prefs.exercises.filter((e) => !e.archived).sort((a, b) => a.order - b.order);
const findEx = (id) => S.prefs.exercises.find((e) => e.id === id);

async function changed() {
  S.idx = model.buildIndex(await db.all('entries'));
  render();
  bc?.postMessage('changed');
  S.sync?.schedule();
}

async function writeEntry(e, day) {
  await db.put('entries', e);
  if (S.sync) {
    const path = `entries/${day.slice(0, 7)}/${S.config.device}.jsonl`;
    await db.put('outbox', { id: e.id, path, line: JSON.stringify(e) });
  }
}

async function addSet(exId, day, n) {
  if (!Number.isFinite(n) || n <= 0) return;
  await writeEntry({ id: ulid(), ex: exId, day, ts: localIso(), n: Math.round(n) }, day);
  await changed();
}

async function undoLast(exId, day) {
  const last = model.setsFor(S.idx, exId, day).at(-1);
  if (!last) return;
  await writeEntry({ id: ulid(), op: 'del', ref: last.id, ts: localIso() }, last.day);
  await changed();
}

async function toggleRest(ex, day) {
  const scheduled = (ex.restWeekdays || []).includes(isoWd(day));
  const want = !model.isRest(ex, day, S.skips);
  const value = want === scheduled ? null : want ? 'rest' : 'clear';
  const skips = structuredClone(S.skips);
  skips[ex.id] = skips[ex.id] || {};
  if (value === null) delete skips[ex.id][day];
  else skips[ex.id][day] = value;
  S.skips = skips;
  await setMeta('skips', skips);
  if (S.sync) {
    const p = await getMeta('pendingSkips', {});
    p[ex.id] = p[ex.id] || {};
    p[ex.id][day] = value;
    await setMeta('pendingSkips', p);
  }
  await changed();
}

function isoWd(day) {
  const w = parseDay(day).getDay();
  return w === 0 ? 7 : w;
}

async function saveExercise(ex) {
  ex.updatedAt = new Date().toISOString();
  if (S.sync) {
    const p = await getMeta('pendingPrefs', {});
    p.exercises = p.exercises || {};
    p.exercises[ex.id] = ex;
    await setMeta('pendingPrefs', p);
    S.prefs = applyPendingPrefs(S.prefs, { exercises: { [ex.id]: ex } });
  } else {
    S.prefs = applyPendingPrefs(S.prefs, { exercises: { [ex.id]: ex } });
  }
  await setMeta('prefs', S.prefs);
  await changed();
}

// ---------- main list ----------

function visibleDays() {
  const n = S.prefs.settings?.days || 7;
  return Array.from({ length: n }, (_, i) => addDays(S.today, -i));
}

function routeExId() {
  const m = /^#\/ex\/([^/]+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

function render() {
  S.today = dayKey();
  const exId = routeExId();
  const ex = exId ? findEx(exId) : null;
  if (ex) {
    S.pop = null;
    document.querySelector('.popover')?.remove();
    root.className = 'is-detail';
    root.replaceChildren(...renderDetailView({
      ex, idx: S.idx, skips: S.skips, today: S.today,
      onBack: () => { location.hash = ''; },
      onEdit: () => editExercise(ex),
    }));
    return;
  }
  root.className = '';
  const list = exercises();
  root.replaceChildren(
    header(),
    list.length ? table(list) : emptyState(),
    list.length ? h('p', { class: 'hint' }, 'Click a day to log a set. Right-click a day to mark it as a rest day.') : null
  );
  if (S.pop) renderPopover();
}

function header() {
  return h('header', { class: 'top' },
    h('h1', {}, 'Workouts'),
    h('div', { class: 'actions' },
      h('span', { class: 'sync', id: 'sync' }, statusText()),
      iconButton('Add exercise', 'M12 5v14M5 12h14', () => editExercise(null)),
      iconButton('Settings', 'M4 6h16M4 12h16M4 18h16', openSettings)
    )
  );
}

function statusText() {
  const st = S.status;
  if (!S.sync) return 'This browser only';
  if (st.state === 'syncing') return 'Syncing…';
  if (st.state === 'pending') return 'Saving…';
  if (st.state === 'offline') return st.queued ? `Offline, ${st.queued} waiting` : 'Offline';
  if (st.state === 'error') return 'Sync error';
  return 'Synced';
}

function renderStatus() {
  const el = document.getElementById('sync');
  if (!el) return;
  el.textContent = statusText();
  el.className = 'sync s-' + S.status.state;
  el.title = S.status.message || '';
}

function iconButton(label, d, onclick) {
  return h('button', { class: 'icon', 'aria-label': label, title: label, onclick },
    svg('svg', { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' })));
}

function emptyState() {
  return h('div', { class: 'empty' },
    h('p', {}, 'No exercises yet. Add one to start tracking.'),
    h('button', { class: 'primary', onclick: () => editExercise(null) }, 'Add exercise'));
}

function table(list) {
  const days = visibleDays();
  return h('div', { class: 'sheet' },
    h('div', { class: 'row head' },
      h('div', { class: 'name' }),
      h('div', { class: 'cells' }, days.map((d) =>
        h('div', { class: 'dayhead' + (d === S.today ? ' today' : '') },
          h('span', {}, DOW[parseDay(d).getDay()]), h('b', {}, String(parseDay(d).getDate())))))),
    list.map((ex) => row(ex, days)));
}

function row(ex, days) {
  const series = model.scoreSeries(S.idx, ex, S.skips, S.today);
  const score = series.length ? series.at(-1).s : 0;
  return h('div', { class: 'row', vars: { '--c': ex.color } },
    h('button', {
      class: 'name',
      onclick: () => { S.pop = null; location.hash = '#/ex/' + encodeURIComponent(ex.id); },
      title: `Strength ${Math.round(score * 100)}%. Click for details.`,
    }, ring(score), h('span', {}, ex.name)),
    h('div', { class: 'cells' }, days.map((d) => cell(ex, d))));
}

function ring(score) {
  const r = 13;
  const c = 2 * Math.PI * r;
  return svg('svg', { class: 'ring', width: 34, height: 34, viewBox: '0 0 34 34', 'aria-hidden': 'true' },
    svg('circle', { class: 'bg', cx: 17, cy: 17, r }),
    svg('circle', { class: 'fg', cx: 17, cy: 17, r, 'stroke-dasharray': `${(score * c).toFixed(1)} ${c.toFixed(1)}`, transform: 'rotate(-90 17 17)' }));
}

function cell(ex, day) {
  const t = model.total(S.idx, ex.id, day);
  const st = model.status(S.idx, ex, day, S.skips, S.today);
  const restOnly = st === 'rest' && t === 0;
  const label = `${ex.name}, ${DOW[parseDay(day).getDay()]} ${parseDay(day).getDate()}: ${restOnly ? 'rest day' : `${t} of ${ex.target} ${ex.unit}`}`;
  return h('button', {
    class: `cell s-${st}` + (S.pop && S.pop.exId === ex.id && S.pop.day === day ? ' open' : ''),
    'data-ex': ex.id, 'data-day': day, 'aria-label': label,
    onclick: (e) => { e.stopPropagation(); S.pop = { exId: ex.id, day }; render(); },
    oncontextmenu: (e) => { e.preventDefault(); toggleRest(ex, day); },
  }, h('span', { class: 'v' }, restOnly ? 'Rest' : String(t)), h('span', { class: 'u' }, restOnly ? '' : ex.unit));
}

// ---------- log popover ----------

function closePopover() {
  S.pop = null;
  document.querySelector('.popover')?.remove();
  render();
}

function renderPopover() {
  document.querySelector('.popover')?.remove();
  const ex = findEx(S.pop.exId);
  const anchor = document.querySelector(`.cell[data-ex="${S.pop.exId}"][data-day="${S.pop.day}"]`);
  if (!ex || !anchor) { S.pop = null; return; }
  const day = S.pop.day;
  const sets = model.setsFor(S.idx, ex.id, day);
  const t = model.total(S.idx, ex.id, day);
  const rest = model.isRest(ex, day, S.skips);
  const d = parseDay(day);
  const input = h('input', { type: 'number', min: 1, inputmode: 'numeric', placeholder: 'Other amount', 'aria-label': `Other amount in ${ex.unit}`,
    value: S.pop.draft || '', oninput: () => { S.pop.draft = input.value; } });
  const addTyped = () => { const n = Number(input.value); S.pop.draft = ''; return addSet(ex.id, day, n); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') addTyped(); });

  const pop = h('div', { class: 'popover', role: 'dialog', 'aria-label': `Log ${ex.name}`, vars: { '--c': ex.color }, onclick: (e) => e.stopPropagation() },
    h('div', { class: 'pop-head' }, h('b', {}, ex.name), h('span', {}, `${DOW[d.getDay()]}, ${d.toLocaleString(undefined, { month: 'short' })} ${d.getDate()}`)),
    h('div', { class: 'pop-total' }, h('b', {}, String(t)), h('span', {}, `of ${ex.target} ${ex.unit}`)),
    h('div', { class: 'bar' }, h('div', { vars: { '--p': Math.min(t / ex.target, 1) * 100 + '%' } })),
    sets.length ? h('div', { class: 'chips' }, sets.map((s) => h('span', {}, `${s.n} at ${timeOf(s.ts)}`))) : null,
    h('div', { class: 'quick' }, (ex.quickAdd || [5, 10, 20]).map((n) =>
      h('button', { class: 'primary', onclick: () => addSet(ex.id, day, n) }, `+${n}`))),
    h('div', { class: 'custom' }, input, h('button', { class: 'outline', onclick: addTyped }, 'Add')),
    h('div', { class: 'pop-foot' },
      h('button', { class: 'link', disabled: !sets.length, onclick: () => undoLast(ex.id, day) }, 'Undo last set'),
      h('button', { class: 'link', onclick: () => toggleRest(ex, day) }, rest ? 'Clear rest day' : 'Mark as rest day')));

  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - w - 8));
  pop.style.setProperty('left', left + 'px');
  pop.style.setProperty('top', window.scrollY + r.bottom + 6 + 'px');
  if (S.pop.draft) { input.focus(); input.setSelectionRange?.(input.value.length, input.value.length); }
  else pop.querySelector('.quick button')?.focus();
}

function timeOf(ts) {
  const m = /T(\d\d):(\d\d)/.exec(ts);
  if (!m) return '';
  const hh = Number(m[1]);
  return `${hh % 12 || 12}:${m[2]} ${hh < 12 ? 'AM' : 'PM'}`;
}

document.addEventListener('click', () => S.pop && closePopover());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.pop) closePopover(); });
window.addEventListener('resize', () => S.pop && renderPopover());
window.addEventListener('hashchange', () => { S.pop = null; if (S.config) render(); });

// ---------- edit exercise ----------

function editExercise(existing) {
  const ex = existing ? structuredClone(existing) : {
    id: 'ex_' + ulid().slice(-10).toLowerCase(), name: '', color: PALETTE[10], unit: 'reps', target: 100,
    quickAdd: [5, 10, 20], restWeekdays: [], order: Math.max(-1, ...S.prefs.exercises.map((e) => e.order)) + 1, archived: false,
  };
  const name = h('input', { id: 'f-name', required: true, value: ex.name, maxlength: 40 });
  const target = h('input', { id: 'f-target', type: 'number', min: 1, required: true, value: String(ex.target) });
  const unit = h('select', { id: 'f-unit' }, h('option', { value: 'reps' }, 'Reps'), h('option', { value: 'sec' }, 'Seconds'));
  unit.value = ex.unit;
  const quick = h('input', { id: 'f-quick', value: (ex.quickAdd || []).join(', ') });
  let color = ex.color;
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Color' }, PALETTE.map((c) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(c === color), 'aria-label': c, class: 'swatch', vars: { '--s': c },
      onclick: (e) => { color = c; swatches.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); } })));
  const restBoxes = WEEKDAYS.map(([n, label]) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', value: String(n), checked: (ex.restWeekdays || []).includes(n) }), label));
  const archive = h('input', { type: 'checkbox', checked: !!ex.archived });

  const dlg = h('dialog', { class: 'dialog' });
  const form = h('form', { method: 'dialog' },
    h('h2', {}, existing ? 'Edit exercise' : 'New exercise'),
    field('Name', name, 'f-name'),
    h('div', { class: 'two' }, field('Daily target', target, 'f-target'), field('Unit', unit, 'f-unit')),
    field('Quick-add buttons', quick, 'f-quick', 'Up to three amounts, separated by commas'),
    h('fieldset', {}, h('legend', {}, 'Color'), swatches),
    h('fieldset', {}, h('legend', {}, 'Regular rest days'), h('div', { class: 'checks' }, restBoxes)),
    existing ? h('label', { class: 'check' }, archive, 'Archive (hide from the list, keep history)') : null,
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'outline', onclick: () => dlg.close() }, 'Cancel'),
      h('button', { type: 'submit', class: 'primary' }, 'Save')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!name.value.trim() || !(Number(target.value) > 0)) return;
    ex.name = name.value.trim();
    ex.target = Math.round(Number(target.value));
    ex.unit = unit.value;
    ex.color = color;
    ex.quickAdd = quick.value.split(',').map((s) => Math.round(Number(s.trim()))).filter((n) => n > 0).slice(0, 3);
    if (!ex.quickAdd.length) ex.quickAdd = [5, 10, 20];
    ex.restWeekdays = restBoxes.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => Number(i.value));
    ex.archived = existing ? archive.checked : false;
    dlg.close();
    if (ex.archived && routeExId() === ex.id) location.hash = '';
    await saveExercise(ex);
  });
  dlg.append(form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function field(label, control, id, help) {
  return h('div', { class: 'field' }, h('label', { for: id }, label), control, help ? h('small', {}, help) : null);
}

// ---------- settings ----------

function openSettings() {
  const dlg = h('dialog', { class: 'dialog' });
  const c = S.config;
  dlg.append(h('form', { method: 'dialog' },
    h('h2', {}, 'Settings'),
    c.mode === 'github'
      ? h('dl', { class: 'facts' },
          h('dt', {}, 'Data repo'), h('dd', {}, c.repo),
          h('dt', {}, 'This device'), h('dd', {}, c.device),
          h('dt', {}, 'Sync'), h('dd', {}, S.status.message || statusText()),
          S.status.tokenExpires ? [h('dt', {}, 'Token expires'), h('dd', {}, S.status.tokenExpires)] : null)
      : h('p', {}, 'Data is stored in this browser only. Sign out and connect a GitHub repo to sync.'),
    h('div', { class: 'buttons wrap' },
      c.mode === 'github' ? h('button', { type: 'button', class: 'outline', onclick: () => S.sync.run() }, 'Sync now') : null,
      h('button', { type: 'button', class: 'outline', onclick: exportCsv }, 'Download CSV'),
      h('button', { type: 'button', class: 'outline', onclick: exportJson }, 'Download JSON')),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'danger', onclick: signOut }, 'Sign out of this browser'),
      h('button', { type: 'submit', class: 'primary' }, 'Done'))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function exportCsv() {
  const idx = model.buildIndex(await db.all('entries'));
  const rows = [['date', 'time', 'exercise', 'amount', 'unit', 'id']];
  for (const sets of idx.byKey.values()) for (const s of sets) {
    const ex = findEx(s.ex);
    rows.push([s.day, s.ts, ex?.name || s.ex, s.n, ex?.unit || '', s.id]);
  }
  rows.sort((a, b) => (a[1] < b[1] ? -1 : 1));
  const csv = rows.map((r) => r.map((v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  download(`workouts-${S.today}.csv`, csv + '\n', 'text/csv');
}

async function exportJson() {
  const data = { exportedAt: localIso(), prefs: S.prefs, skips: S.skips, entries: await db.all('entries') };
  download(`workouts-${S.today}.json`, JSON.stringify(data, null, 2), 'application/json');
}

async function signOut() {
  const queued = (await db.all('outbox')).length;
  const msg = queued
    ? `${queued} change(s) haven't synced yet and will be lost. Sign out anyway?`
    : 'Remove the token and local copy from this browser? Your data stays in the repo.';
  if (!confirm(msg)) return;
  await wipe();
  location.reload();
}

// ---------- setup ----------

function renderSetup(error) {
  const token = h('input', { id: 's-token', type: 'password', required: true, autocomplete: 'off', spellcheck: 'false' });
  const repo = h('input', { id: 's-repo', required: true, placeholder: 'owner/workout-data', spellcheck: 'false' });
  const device = h('input', { id: 's-device', required: true, value: guessDevice(), spellcheck: 'false' });
  const err = h('p', { class: 'error', role: 'alert' }, error || '');
  const submit = h('button', { type: 'submit', class: 'primary' }, 'Connect');
  const form = h('form', { class: 'setup' },
    h('h1', {}, 'Workouts'),
    h('p', {}, 'Your data is kept in a private GitHub repo. Create one (it can be empty), then make a fine-grained token with access to only that repo and Contents set to Read and write.'),
    field('Token', token, 's-token'),
    field('Data repo', repo, 's-repo', 'owner/name'),
    field('Name for this device', device, 's-device', 'Each device writes its own files, so pick a different name per Mac or browser.'),
    err,
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'link', onclick: useLocal }, 'Try it without syncing'),
      submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = true;
    submit.textContent = 'Connecting…';
    err.textContent = '';
    try {
      await connect(token.value.trim(), repo.value.trim(), slug(device.value));
    } catch (x) {
      err.textContent = x.message;
      submit.disabled = false;
      submit.textContent = 'Connect';
    }
  });
  root.className = '';
  root.replaceChildren(form);
}

function guessDevice() {
  return /iPhone/.test(navigator.userAgent) ? 'iphone' : /Mac/.test(navigator.platform || navigator.userAgent) ? 'mac' : 'browser';
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'device';

async function connect(token, repo, device) {
  const gh = new GitHub({ token, repo });
  let info;
  try {
    info = await gh.repoInfo();
  } catch (e) {
    if (e.status === 401) throw new Error('GitHub rejected the token. Check you copied all of it.');
    if (e.status === 404) throw new Error(`Can’t see ${repo}. Check the name, and that the token’s repository access includes it.`);
    if (e.status === 0) throw new Error('Can’t reach GitHub. Check your connection.');
    throw e;
  }
  const branch = info.default_branch || 'main';
  // Write test: create prefs.json if the repo doesn't have one yet.
  try {
    const existing = await gh.getFile('prefs.json', branch);
    if (!existing) await gh.putFile('prefs.json', JSON.stringify(defaultPrefs(), null, 2) + '\n', null, branch, 'Set up Workouts');
  } catch (e) {
    if (e.status === 403 || e.status === 404) throw new Error('The token can read the repo but not write to it. Set Contents to Read and write.');
    throw e;
  }
  await setMeta('config', { mode: 'github', token, repo, branch, device });
  await start();
}

async function useLocal() {
  await setMeta('config', { mode: 'local' });
  await start();
}

// ---------- boot ----------

async function start() {
  S.config = await getMeta('config', null);
  if (!S.config) return renderSetup();
  await load();
  if (S.config.mode === 'github') {
    S.sync = new Sync(new GitHub(S.config), S.config, {
      onStatus: (st) => { S.status = st; renderStatus(); },
      onChange: async () => { await load(); render(); bc?.postMessage('changed'); },
    });
    S.sync.start();
  }
  render();
  // Roll the columns over at midnight.
  setInterval(() => { if (dayKey() !== S.today) render(); }, 60 * 1000);
}

start().catch((e) => {
  root.replaceChildren(h('p', { class: 'error' }, 'Workouts failed to start: ' + e.message));
  console.error(e);
});
