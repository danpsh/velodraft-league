// The race calendar (calendar.html): the big races of 2027 month by month,
// with what is on now and what is next. UCI points come from every race;
// these are where most of them are won.
import { watchUser } from './firebase.js';
import { loadRaceCalendar } from './feed.js';
import { SEASON } from './league-model.js';
import { shortName, dateRange } from './season-model.js';
import { el, render, loading, notice, mountShell, showUser, setNav, mainTabs } from './ui.js';

const app = document.getElementById('app');
mountShell();
setNav({ tabs: mainTabs('calendar'), segments: [], matchup: null });

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const GRAND_TOURS = new Set(['giro-d-italia', 'tour-de-france', 'vuelta-a-espana']);
const MONUMENTS = new Set(['milano-sanremo', 'ronde-van-vlaanderen', 'paris-roubaix', 'liege-bastogne-liege', 'il-lombardia']);

// The type of race in a word or two.
function kindOf(race) {
  if (GRAND_TOURS.has(race.slug)) return 'Grand Tour';
  if (MONUMENTS.has(race.slug)) return 'Monument';
  if (/world/i.test(race.race) || /world/i.test(race.slug)) return 'Worlds';
  return race.kind === 'oneday' ? 'One-day' : 'Stage race';
}

export function calendarView(races, today = new Date().toISOString().slice(0, 10)) {
  const sorted = [...races].sort((a, b) => a.start.localeCompare(b.start) || a.race.localeCompare(b.race));
  const next = sorted.find((r) => r.start > today);
  const on = sorted.filter((r) => r.start <= today && r.end >= today);
  const done = sorted.filter((r) => r.end < today).length;
  const byMonth = new Map();
  for (const r of sorted) {
    const m = Number(r.start.slice(5, 7)) - 1;
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(r);
  }
  const stateOf = (r) => (r.end < today ? 'done' : r.start <= today ? 'on' : r === next ? 'next' : 'later');
  const summary = on.length
    ? `Racing now: ${on.map(shortName).join(', ')}`
    : next ? `Next: ${shortName(next)}, ${dateRange(next.start, next.end)}` : 'The season is over.';
  return el('div', { class: 'stack' },
    el('div', { class: 'page-head' },
      el('div', {},
        el('p', { class: 'eyebrow' }, `${SEASON} season · ${sorted.length} big races`),
        el('h1', { class: 'title' }, 'Race calendar'),
        el('p', { class: 'lede' }, 'Every race on the UCI calendar gives points. These are the big ones, where most of them are won: one-day classics, the week-long stage races and the three Grand Tours.'))),
    el('section', { class: 'cal-now' },
      el('p', { class: 'cal-now__label' }, `${done} of ${sorted.length} raced`),
      el('p', { class: 'cal-now__text' }, summary)),
    [...byMonth.entries()].map(([m, list]) => el('section', { class: 'card cal-month' },
      el('h2', { class: 'cal-month__name' }, MONTHS[m]),
      el('ol', { class: 'cal-list' }, list.map((r) => el('li', { class: `cal-race cal-race--${stateOf(r)}${GRAND_TOURS.has(r.slug) ? ' cal-race--gt' : ''}` },
        el('span', { class: 'cal-race__when' }, dateRange(r.start, r.end)),
        el('span', { class: 'cal-race__name' }, r.race),
        el('span', { class: 'cal-race__kind' }, kindOf(r)),
        el('span', { class: 'cal-race__state' }, { done: 'Done', on: 'Racing', next: 'Next', later: '' }[stateOf(r)])))))));
}

async function show() {
  render(app, loading('Loading the calendar'));
  try {
    const calendar = await loadRaceCalendar();
    render(app, calendarView(calendar ? calendar.races : []));
  } catch (error) {
    console.error(error);
    render(app, notice('The calendar could not be loaded right now. Reload to try again.'));
  }
}

watchUser((user) => {
  showUser(user);
  setNav({ tabs: mainTabs('calendar', { signedIn: !!user }) });
  show();
});
