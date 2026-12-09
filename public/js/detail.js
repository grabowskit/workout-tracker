// Exercise detail screen (spec P0-6): header + 6 cards with hand-drawn SVG charts.
import { h, svg, addDays, parseDay } from './util.js';
import * as model from './model.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WD_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function shortDate(day) {
  const d = parseDay(day);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function diffDays(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}

function fmtDelta(n) {
  return (n > 0 ? '+' : '') + n + '%';
}

function fmtDays(n) {
  return `${n} ${n === 1 ? 'day' : 'days'}`;
}

function subtitle(ex) {
  const u = ex.unit === 'sec' ? (ex.target === 1 ? 'second' : 'seconds') : (ex.target === 1 ? 'rep' : 'reps');
  let text = `Target ${ex.target.toLocaleString()} ${u} a day.`;
  const rest = [...new Set(ex.restWeekdays || [])].filter((w) => w >= 1 && w <= 7).sort((a, b) => a - b);
  if (rest.length) {
    const names = rest.map((w) => WD_FULL[w - 1]).join(', ');
    text += ` Rest days on ${names}.`;
  }
  return text;
}

export function renderDetailView({ ex, idx, skips, today, onBack, onEdit }) {
  const series = model.scoreSeries(idx, ex, skips, today);
  const changes = model.scoreChanges(series, today);
  const curStreak = model.currentStreak(idx, ex, skips, today);
  const allStreaks = model.streaks(idx, ex, skips, today);
  const bestStreak = allStreaks.length ? allStreaks[0].n : 0;
  const total = model.totalAll(idx, ex.id);
  const weekly = model.weeklyTotals(idx, ex, skips, today, 12);
  const cal = model.calendarGrid(idx, ex, skips, today, 26);
  const freq = model.weekdayFrequency(idx, ex, skips, today, 6);

  const head = h('header', { class: 'detail-head', vars: { '--c': ex.color } },
    h('div', { class: 'detail-head-inner' },
      h('div', { class: 'detail-nav' },
        h('button', { class: 'icon on-color', 'aria-label': 'Back to all workouts', title: 'Back to all workouts', onclick: onBack },
          svg('svg', { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
            svg('path', { d: 'M19 12H5M12 19l-7-7 7-7', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))),
        h('button', { class: 'icon on-color', 'aria-label': 'Edit exercise', title: 'Edit exercise', onclick: onEdit },
          svg('svg', { width: 20, height: 20, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
            svg('path', { d: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })))),
      h('h1', {}, ex.name),
      h('p', { class: 'detail-sub' }, subtitle(ex))));

  const grid = h('div', { class: 'detail-grid', vars: { '--c': ex.color } },
    overviewCard(ex, changes, curStreak, bestStreak, total),
    strengthCard(ex, series, freq.months, today),
    historyCard(ex, weekly),
    calendarCard(ex, cal),
    streaksCard(allStreaks.slice(0, 4)),
    frequencyCard(freq));

  return [head, grid];
}

function overviewCard(ex, changes, curStreak, bestStreak, total) {
  const unitPlural = ex.unit === 'sec' ? 'seconds' : 'reps';
  const items = [
    [`${changes.score}%`, 'Strength'],
    [fmtDelta(changes.month), 'This month'],
    [fmtDelta(changes.year), 'This year'],
    [fmtDays(curStreak), 'Current streak'],
    [fmtDays(bestStreak), 'Best streak'],
    [total.toLocaleString(), `Total ${unitPlural}`],
  ];
  return h('section', { class: 'card full', 'data-card': 'overview' },
    h('h2', {}, 'Overview'),
    h('div', { class: 'stats' }, items.map(([val, label]) =>
      h('div', { class: 'stat' },
        h('div', { class: 'stat-val' }, val),
        h('div', { class: 'stat-label' }, label)))));
}

function strengthCard(ex, series, months, today) {
  const winStart = `${months[0].key}-01`;
  const span = Math.max(1, diffDays(winStart, today));
  const xOf = (d) => (diffDays(winStart, d) / span) * 400;
  const yOf = (s) => 120 - s * 100;

  const pts = [];
  if (series.length) {
    const first = series[0].day;
    const plotStart = first > winStart ? first : winStart;
    for (let d = plotStart; d <= today; d = addDays(d, 1)) {
      pts.push([xOf(d), yOf(model.scoreOn(series, d))]);
    }
  }

  const labelEls = months.map((mo) => {
    const start = `${mo.key}-01`;
    const dim = new Date(mo.year, mo.month, 0).getDate();
    const rawEnd = `${mo.key}-${String(dim).padStart(2, '0')}`;
    const end = rawEnd > today ? today : rawEnd;
    const midX = Math.max(16, Math.min(384, (xOf(start) + xOf(end)) / 2));
    return svg('text', { class: 'axis-label', x: midX.toFixed(1), y: 144, 'text-anchor': 'middle' }, MONTHS[mo.month - 1]);
  });

  const latestPct = series.length ? Math.round(series.at(-1).s * 100) : 0;
  const aria = series.length
    ? `${ex.name} strength score over the last 6 months, currently ${latestPct} percent`
    : `${ex.name} strength score, no data yet`;

  return h('section', { class: 'card half', 'data-card': 'strength' },
    h('h2', {}, 'Strength'),
    svg('svg', { class: 'chart', viewBox: '0 0 400 150', role: 'img', 'aria-label': aria },
      svg('line', { class: 'gridline', x1: 0, y1: 20, x2: 400, y2: 20 }),
      svg('line', { class: 'gridline', x1: 0, y1: 70, x2: 400, y2: 70 }),
      svg('line', { class: 'gridline', x1: 0, y1: 120, x2: 400, y2: 120 }),
      pts.length >= 2
        ? svg('polyline', { class: 'score-line', points: pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ') })
        : pts.length === 1
          ? svg('circle', { class: 'score-dot', cx: pts[0][0].toFixed(1), cy: pts[0][1].toFixed(1), r: 3.5 })
          : svg('text', { class: 'chart-empty', x: 200, y: 74, 'text-anchor': 'middle' }, 'No data yet'),
      ...labelEls));
}

function historyCard(ex, { weeklyTarget, weeks }) {
  const sub = ex.unit === 'sec' ? 'Seconds per week' : 'Reps per week';
  const maxVal = Math.max(weeklyTarget * 1.15, ...weeks.map((w) => w.total), ex.target, 1);
  const goalY = (130 - (weeklyTarget / maxVal) * 120).toFixed(1);

  const barEls = weeks.map((w, i) => {
    if (!w.total) return null;
    const hBar = Math.max(3, (w.total / maxVal) * 120);
    const y = (130 - hBar).toFixed(1);
    const cls = 'bar-rect ' + (w.met ? 'is-met' : w.isCurrent ? 'is-cur' : 'is-under');
    return svg('rect', { class: cls, x: 6 + i * 33, y, width: 22, height: hBar.toFixed(1), rx: 3 },
      svg('title', {}, `${shortDate(w.start)}: ${w.total.toLocaleString()} ${ex.unit}`));
  });

  return h('section', { class: 'card half', 'data-card': 'history' },
    h('div', { class: 'card-head' }, h('h2', {}, 'History'), h('span', { class: 'card-sub' }, sub)),
    svg('svg', { class: 'chart', viewBox: '0 0 400 150', role: 'img', 'aria-label': `Weekly ${ex.name} totals for the last ${weeks.length} weeks` },
      weeklyTarget > 0 ? svg('line', { class: 'goal-line', x1: 0, y1: goalY, x2: 400, y2: goalY }) : null,
      ...barEls,
      svg('text', { class: 'axis-label', x: 2, y: 144 }, shortDate(weeks[0].start)),
      svg('text', { class: 'axis-label', x: 398, y: 144, 'text-anchor': 'end' }, 'This week')));
}

function calendarCard(ex, cells) {
  const step = 17;
  const cols = cells.length / 7;
  const width = cols * step - 3;
  const height = 7 * step - 3;

  const rects = cells.map((c) => {
    if (c.state === 'future') return null;
    const isRest = c.state === 'rest';
    const x = c.col * step + (isRest ? 0.5 : 0);
    const y = c.row * step + (isRest ? 0.5 : 0);
    const sz = isRest ? 13 : 14;
    const desc = c.state === 'rest'
      ? 'Rest day'
      : c.state === 'met'
        ? `${c.total.toLocaleString()} ${ex.unit} (Target hit)`
        : c.state === 'partial'
          ? `${c.total.toLocaleString()} ${ex.unit} (Under target)`
          : `0 ${ex.unit}`;
    return svg('rect', { class: `cal-cell c-${c.state}`, x, y, width: sz, height: sz, rx: 2 },
      svg('title', {}, `${shortDate(c.day)}: ${desc}`));
  });

  return h('section', { class: 'card full', 'data-card': 'calendar' },
    h('div', { class: 'card-head wrap' },
      h('h2', {}, 'Calendar'),
      h('div', { class: 'legend' },
        h('span', {}, h('span', { class: 'swatch-sq c-empty' }), 'None'),
        h('span', {}, h('span', { class: 'swatch-sq c-partial' }), 'Under target'),
        h('span', {}, h('span', { class: 'swatch-sq c-met' }), 'Target hit'),
        h('span', {}, h('span', { class: 'swatch-sq c-rest' }), 'Rest'))),
    h('div', { class: 'cal-wrap' },
      svg('svg', { class: 'cal-svg', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `26-week calendar heatmap for ${ex.name}` },
        ...rects)));
}

function streaksCard(top) {
  const maxN = top.length ? top[0].n : 1;
  return h('section', { class: 'card half', 'data-card': 'streaks' },
    h('h2', {}, 'Best streaks'),
    top.length
      ? h('div', { class: 'streaks' }, top.map((st) => {
          const pct = Math.max(12, Math.round((st.n / maxN) * 100));
          return h('div', { class: 'streak-row' },
            h('span', { class: 'streak-date from' }, shortDate(st.from)),
            h('div', { class: 'streak-track' },
              h('div', { class: 'streak-bar', vars: { '--w': pct + '%' } }, String(st.n))),
            h('span', { class: 'streak-date to' }, shortDate(st.to)));
        }))
      : h('p', { class: 'card-empty' }, 'No streaks yet. Hit your daily target to start one.'));
}

function frequencyCard({ months, counts }) {
  const colX = (c) => 68 + c * 58;
  const rowY = (r) => 34 + r * 23;

  const monthEls = months.map((mo, col) =>
    svg('text', { class: 'axis-label', x: colX(col), y: 14, 'text-anchor': 'middle' }, MONTHS[mo.month - 1]));

  const rowEls = WD_SHORT.flatMap((wd, row) => [
    svg('text', { class: 'axis-label', x: 0, y: rowY(row) + 4 }, wd),
    ...months.map((mo, col) => {
      const n = counts[row][col];
      const r = n === 0 ? 2 : 3 + Math.min(n, 5) * 1.5;
      const tip = `${wd}, ${MONTHS[mo.month - 1]}: ${n} ${n === 1 ? 'day' : 'days'} met`;
      return svg('circle', { class: 'freq-dot ' + (n === 0 ? 'is-zero' : 'is-hit'), cx: colX(col), cy: rowY(row), r },
        svg('title', {}, tip));
    }),
  ]);

  return h('section', { class: 'card half', 'data-card': 'frequency' },
    h('h2', {}, 'Frequency'),
    svg('svg', { class: 'chart', viewBox: '0 0 400 184', role: 'img', 'aria-label': 'Days meeting target by weekday and month' },
      ...monthEls,
      ...rowEls));
}
