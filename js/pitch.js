// Pieces shared by the pages that explain VeloDraft to someone new (the
// homepage, the invite page) and the league home: the "next deadline" card
// and the three steps.
import { el, render } from './ui.js';
import { nextDeadline, nextGrandTour } from './season-model.js';
import { TRANSFER_WINDOWS } from './transfer-model.js';

// The countdown card. By default it follows the Grand Tours (the next one,
// its draft, the ones after); `annual: true` follows the season-long league
// instead (its draft, then races and transfer windows), for leagues that only
// play that. Returns { card, paint(races), fallback() }; until paint, it
// shows "Loading".
export function deadlineCard({ label = 'Next Grand Tour', id = 'deadline-title', annual = false } = {}) {
  const card = el('aside', { class: 'deadline', 'aria-labelledby': id });
  const paint = (races) => {
    const d = annual ? nextDeadline(races, TRANSFER_WINDOWS) : nextGrandTour(races);
    render(card,
      el('p', { class: 'deadline__label' }, label),
      el('h2', { class: 'deadline__title', id }, d.title),
      d.tiles.length ? el('div', { class: 'deadline__tiles' }, d.tiles.map((t) => el('div', { class: 'deadline__tile' },
        el('span', { class: 'deadline__num' }, String(t.num)),
        el('span', { class: 'deadline__unit' }, t.label)))) : null,
      d.rows.length ? el('dl', { class: 'deadline__rows' }, d.rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])) : null);
  };
  const fallback = () => render(card, el('p', { class: 'deadline__label' }, label),
    el('h2', { class: 'deadline__title', id }, annual ? 'Annual League: draft any time' : 'Giro d’Italia: May 8 – 30'));
  render(card, el('p', { class: 'deadline__label' }, label), el('p', { class: 'loading' }, 'Loading the calendar…'));
  return { card, paint, fallback };
}

// The three steps of a season, told for the Grand Tours. `first` replaces
// step one's text, e.g. for someone who was invited rather than someone
// starting a league.
export function howSteps({ first = null } = {}) {
  const step = (n, title, text) => el('li', { class: 'how-step' },
    el('span', { class: 'how-step__num', 'aria-hidden': 'true' }, n),
    el('h3', { class: 'how-step__title' }, title),
    el('p', { class: 'how-step__text' }, text));
  return el('ol', { class: 'how-steps' },
    first ? step('1', first.title, first.text)
      : step('1', 'Challenge a friend', 'Start a league and send the link. One friend, no strangers, no twelve-team waiver wars.'),
    step('2', 'Draft 20 riders', 'In the three days before stage 1, once the start list is out, agree who picks first and the order, then draft.'),
    step('3', 'Score every stage', 'Stage finishes, the GC and the three jerseys all score, for 21 days. Three swaps on each rest day.'));
}
