// Run with: node --test workouts/_tests/*.test.mjs
// (The leading underscore keeps Jekyll from publishing this folder.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../../public/js/model.js';
import { addDays, isoWeekday } from '../../public/js/util.js';
import { applyPendingPrefs, applyPendingSkips, parseLines } from '../../public/js/sync.js';

const ex = { id: 'ex_p', target: 100, restWeekdays: [3] }; // Wednesdays off
const today = '2026-11-29'; // a Sunday
let n = 0;
const set = (day, amount) => ({ id: 'id' + n++, ex: 'ex_p', day, ts: day + 'T08:00:00-06:00', n: amount });

test('weekday helper', () => {
  assert.equal(isoWeekday('2026-11-29'), 7);
  assert.equal(isoWeekday('2026-11-25'), 3);
});

test('totals skip deleted sets', () => {
  const a = set(today, 20), b = set(today, 30);
  const idx = m.buildIndex([a, b, { id: 'x', op: 'del', ref: a.id }]);
  assert.equal(m.total(idx, 'ex_p', today), 30);
});

test('status: met, partial, empty, rest, pending', () => {
  const idx = m.buildIndex([set('2026-11-28', 100), set('2026-11-27', 40), set('2026-11-25', 0)]);
  assert.equal(m.status(idx, ex, '2026-11-28', {}, today), 'met');
  assert.equal(m.status(idx, ex, '2026-11-27', {}, today), 'partial');
  assert.equal(m.status(idx, ex, '2026-11-26', {}, today), 'empty');
  assert.equal(m.status(idx, ex, '2026-11-25', {}, today), 'rest');
  assert.equal(m.status(idx, ex, today, {}, today), 'pending');
  assert.equal(m.status(idx, ex, '2026-11-25', { ex_p: { '2026-11-25': 'clear' } }, today), 'empty');
  assert.equal(m.status(idx, ex, '2026-11-26', { ex_p: { '2026-11-26': 'rest' } }, today), 'rest');
});

test('streak passes through rest days without adding, ignores pending today', () => {
  // Sat, Fri, Thu met; Wed rest; Tue, Mon met; Sun 22 partial
  const days = ['2026-11-28', '2026-11-27', '2026-11-26', '2026-11-24', '2026-11-23'];
  const idx = m.buildIndex([...days.map((d) => set(d, 100)), set('2026-11-22', 50), set(today, 20)]);
  assert.equal(m.currentStreak(idx, ex, {}, today), 5);
  const best = m.streaks(idx, ex, {}, today)[0];
  assert.deepEqual(best, { from: '2026-11-23', to: '2026-11-28', n: 5 });
});

test('a miss ends the streak', () => {
  const idx = m.buildIndex([set('2026-11-28', 100), set('2026-11-26', 100)]);
  assert.equal(m.currentStreak(idx, ex, {}, today), 1);
});

test('score: rises toward 1, capped per day, unchanged on rest and pending', () => {
  const entries = [];
  for (let d = '2026-09-01'; d <= '2026-11-28'; d = addDays(d, 1)) entries.push(set(d, 300));
  const idx = m.buildIndex(entries);
  const s = m.scoreSeries(idx, ex, {}, today);
  const last = s.at(-1).s;
  assert.ok(last > 0.95 && last < 1, `score ${last}`);
  assert.equal(s.at(-1).s, s.at(-2).s); // today pending
  const wed = s.findIndex((p) => p.day === '2026-11-25');
  assert.ok(s[wed].s > s[wed - 1].s); // 300 on a rest day is still Met, so it counts
  const half = m.scoreSeries(m.buildIndex([set('2026-11-01', 100)]), { ...ex, restWeekdays: [] }, {}, '2026-11-15');
  assert.ok(Math.abs(half.at(-1).s - (1 - m.M) * Math.pow(m.M, 13)) < 1e-9);
});

test('pending prefs and skips survive a remote update', () => {
  const remote = { version: 1, exercises: [{ id: 'a', name: 'Old', updatedAt: '2026-11-01' }, { id: 'b', name: 'B', updatedAt: '2026-11-01' }], settings: { days: 7 } };
  const merged = applyPendingPrefs(remote, { exercises: { a: { id: 'a', name: 'New', updatedAt: '2026-11-29' }, c: { id: 'c', name: 'C' } } });
  assert.deepEqual(merged.exercises.map((e) => e.name), ['New', 'B', 'C']);
  const stale = applyPendingPrefs(remote, { exercises: { b: { id: 'b', name: 'Stale', updatedAt: '2026-10-01' } } });
  assert.equal(stale.exercises[1].name, 'B');
  const skips = applyPendingSkips({ a: { '2026-11-25': 'rest' } }, { a: { '2026-11-25': null, '2026-11-26': 'rest' } });
  assert.deepEqual(skips, { a: { '2026-11-26': 'rest' } });
});

test('damaged lines are skipped, not fatal', () => {
  assert.equal(parseLines('{"id":"1"}\nnot json\n\n{"id":"2"}\n').length, 2);
});

test('totalAll sums only non-deleted sets for the requested exercise', () => {
  const a = set('2026-11-28', 40), b = set('2026-11-29', 60), c = set('2026-11-29', 25);
  const other = { id: 'other1', ex: 'ex_other', day: '2026-11-29', ts: '2026-11-29T08:00:00-06:00', n: 500 };
  const idx = m.buildIndex([a, b, c, other, { id: 'del1', op: 'del', ref: c.id }]);
  assert.equal(m.totalAll(idx, 'ex_p'), 100);
  assert.equal(m.totalAll(idx, 'ex_other'), 500);
  assert.equal(m.totalAll(idx, 'ex_none'), 0);
});

test('scoreChanges computes month and year deltas in percentage points', () => {
  assert.deepEqual(m.scoreChanges([], today), { score: 0, month: 0, year: 0 });
  const entries = [];
  for (let d = '2026-10-15'; d <= '2026-11-29'; d = addDays(d, 1)) entries.push(set(d, 100));
  const series = m.scoreSeries(m.buildIndex(entries), ex, {}, today);
  const ch = m.scoreChanges(series, today);
  const oct31 = m.scoreOn(series, '2026-10-31');
  const now = series.at(-1).s;
  assert.equal(ch.score, Math.round(now * 100));
  assert.equal(ch.month, Math.round((now - oct31) * 100));
  assert.equal(ch.year, Math.round(now * 100)); // started in 2026, so 0 before Jan 1
  assert.ok(ch.month > 0 && ch.year > ch.month);
});

test('weeklyTotals computes ISO weeks and weeklyTarget = target * activeDays', () => {
  // today = 2026-11-29 (Sunday), so current week is Mon 2026-11-23 .. Sun 2026-11-29
  // ex has restWeekdays: [3] -> 6 active days -> weeklyTarget = 600
  const entries = [
    set('2026-11-23', 100), set('2026-11-24', 100), set('2026-11-26', 100),
    set('2026-11-27', 100), set('2026-11-28', 100), set('2026-11-29', 100), // 600 this week
    set('2026-11-16', 250), // previous week
  ];
  const { weeklyTarget, weeks } = m.weeklyTotals(m.buildIndex(entries), ex, {}, today, 12);
  assert.equal(weeklyTarget, 600);
  assert.equal(weeks.length, 12);
  assert.equal(weeks.at(-1).start, '2026-11-23');
  assert.equal(weeks.at(-1).end, '2026-11-29');
  assert.equal(weeks.at(-1).total, 600);
  assert.equal(weeks.at(-1).isCurrent, true);
  assert.equal(weeks.at(-1).met, true);
  assert.equal(weeks.at(-2).start, '2026-11-16');
  assert.equal(weeks.at(-2).total, 250);
  assert.equal(weeks.at(-2).met, false);
});

test('calendarGrid builds 26 Mon-Sun weeks and marks future days cleanly', () => {
  const tue = '2026-12-08'; // Tuesday (row 1)
  const idx = m.buildIndex([set('2026-12-07', 100), set('2026-12-08', 40)]);
  const cells = m.calendarGrid(idx, ex, { ex_p: { '2026-12-06': 'rest' } }, tue, 26);
  assert.equal(cells.length, 26 * 7);
  const byDay = new Map(cells.map((c) => [c.day, c]));
  assert.equal(byDay.get('2026-12-07').state, 'met');
  assert.equal(byDay.get('2026-12-07').row, 0); // Monday
  assert.equal(byDay.get('2026-12-08').state, 'partial'); // today with 40/100
  assert.equal(byDay.get('2026-12-08').row, 1); // Tuesday
  assert.equal(byDay.get('2026-12-09').state, 'future'); // Wednesday after today
  assert.equal(byDay.get('2026-12-06').state, 'rest'); // explicit rest
  assert.equal(byDay.get('2026-12-02').state, 'rest'); // scheduled Wednesday rest
});

test('weekdayFrequency counts Met days per weekday across the last 6 months', () => {
  // Test year rollover: today = 2026-02-10 -> months Sep 2025 .. Feb 2026
  const d = '2026-02-10'; // Tuesday
  const idx = m.buildIndex([
    set('2026-02-02', 100), // Mon met
    set('2026-02-09', 100), // Mon met
    set('2026-02-10', 40),  // Tue partial (not counted)
    set('2026-01-05', 120), // Mon in Jan met
    set('2025-09-01', 100), // Mon in Sep 2025 met
  ]);
  const { months, counts } = m.weekdayFrequency(idx, ex, {}, d, 6);
  assert.deepEqual(months.map((x) => x.key), ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
  assert.equal(counts[0][5], 2); // Mon in Feb 2026
  assert.equal(counts[1][5], 0); // Tue in Feb 2026 (only 40)
  assert.equal(counts[0][4], 1); // Mon in Jan 2026
  assert.equal(counts[0][0], 1); // Mon in Sep 2025
});
