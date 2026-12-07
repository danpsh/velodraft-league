// Pieces shared by the pages that explain VeloDraft to someone new (the
// homepage, the invite page) and the league home: the "next deadline" card
// and the three steps.
import { el, render } from './ui.js';
import { nextDeadline } from './season-model.js';
import { TRANSFER_WINDOWS } from './transfer-model.js';

// The "next deadline" card: the Annual draft first, then races and transfer
// windows. Returns { card, paint(races) }; until paint, it shows "Loading".
export function deadlineCard({ label = 'Next deadline', id = 'deadline-title' } = {}) {
  const card = el('aside', { class: 'deadline', 'aria-labelledby': id });
  const paint = (races) => {
    const d = nextDeadline(races, TRANSFER_WINDOWS);
    render(card,
      el('p', { class: 'deadline__label' }, label),
      el('h2', { class: 'deadline__title', id }, d.title),
      d.tiles.length ? el('div', { class: 'deadline__tiles' }, d.tiles.map((t) => el('div', { class: 'deadline__tile' },
        el('span', { class: 'deadline__num' }, String(t.num)),
        el('span', { class: 'deadline__unit' }, t.label)))) : null,
      d.rows.length ? el('dl', { class: 'deadline__rows' }, d.rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])) : null);
  };
  const fallback = () => render(card, el('p', { class: 'deadline__label' }, label),
    el('h2', { class: 'deadline__title', id }, 'Annual drafts: Jan 8 – 17'));
  render(card, el('p', { class: 'deadline__label' }, label), el('p', { class: 'loading' }, 'Loading the calendar…'));
  return { card, paint, fallback };
}

// The three steps of a season. `first` replaces step one's text, e.g. for
// someone who was invited rather than someone starting a league.
export function howSteps({ first = null } = {}) {
  const step = (n, title, text) => el('li', { class: 'how-step' },
    el('span', { class: 'how-step__num', 'aria-hidden': 'true' }, n),
    el('h3', { class: 'how-step__title' }, title),
    el('p', { class: 'how-step__text' }, text));
  return el('ol', { class: 'how-steps' },
    first ? step('1', first.title, first.text)
      : step('1', 'Challenge a friend', 'Start a league and send the link. One rival, no strangers, no twelve-team waiver wars.'),
    step('2', 'Draft 30 riders', 'Flip a coin for first pick, then take turns in the live draft room: one pick, then two, then alternate.'),
    step('3', 'Score every stage', 'Top-10 finishes score all season. The dashboard shows who won each race and who leads.'));
}
