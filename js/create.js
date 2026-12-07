// Create a league: name it, pick competitions, get an invite link.
import { watchUser } from './firebase.js';
import { createLeague } from './data.js';
import {
  GAMES, LIMITS, SEASON, EXCLUDABLE_RIDERS, cleanName, validateLeagueInput,
} from './league-model.js';
import {
  el, render, notice, friendlyError, mountShell, showUser, signInCard, suggestedName, setNav,
} from './ui.js';

const app = document.getElementById('app');
mountShell();

function heading() {
  return el('div', { class: 'page-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${SEASON} season · 1-on-1`),
      el('h1', { class: 'title' }, 'Challenge a friend'),
      el('p', { class: 'lede' }, 'A league is you against one opponent. Create it here, then send them the invite link. Each Grand Tour draft opens when its start list is out, from late April for the Giro. The season-long league drafts Jan 8 – 17.')));
}

function form(user) {
  const problems = el('div');
  const leagueName = el('input', {
    class: 'input', id: 'league-name', type: 'text', maxlength: LIMITS.leagueName,
    required: true, autocomplete: 'off', placeholder: 'Daniel vs Tanner',
  });
  const managerName = el('input', {
    class: 'input', id: 'manager-name', type: 'text', maxlength: LIMITS.managerName,
    required: true, autocomplete: 'nickname', value: suggestedName(user),
  });
  const boxes = GAMES.map((game) => {
    const box = el('input', { type: 'checkbox', name: 'games', value: game.id, checked: true });
    return { game, box };
  });
  const excludeBoxes = EXCLUDABLE_RIDERS.map((rider) => {
    const box = el('input', { type: 'checkbox', name: 'excluded', value: rider.key, checked: true });
    return { rider, box };
  });
  const submit = el('button', { class: 'btn btn--primary', type: 'submit' }, 'Create league');

  const node = el('form', { class: 'card', novalidate: true },
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'league-name' }, 'League name'),
      leagueName),
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'manager-name' }, 'Your name in this league'),
      managerName,
      el('p', { class: 'field__hint' }, 'This is what your opponent sees.')),
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'Competitions'),
      el('div', { class: 'checks' }, boxes.map(({ game, box }) =>
        el('label', { class: 'check' }, box,
          el('span', {},
            el('span', { class: 'check__name' }, game.name),
            el('span', { class: 'check__note' }, game.note))))),
      el('p', { class: 'field__hint' }, 'Rules and scoring are the same for every league.')),
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'Draft list'),
      el('div', { class: 'checks' }, excludeBoxes.map(({ rider, box }) =>
        el('label', { class: 'check' }, box,
          el('span', {},
            el('span', { class: 'check__name' }, `Leave out ${rider.name}`),
            el('span', { class: 'check__note' }, 'Recommended. He scored far more than anyone else last season, so whoever wins the coin flip for first pick would start well ahead. Untick to allow him.'))))),
      el('p', { class: 'field__hint' }, 'This cannot be changed after the league is created.')),
    el('div', { class: 'form-actions' },
      submit,
      el('a', { class: 'btn btn--quiet', href: 'index.html' }, 'Cancel')));

  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = {
      leagueName: cleanName(leagueName.value, LIMITS.leagueName),
      managerName: cleanName(managerName.value, LIMITS.managerName),
      games: Object.fromEntries(boxes.map(({ game, box }) => [game.id, box.checked])),
      excluded: excludeBoxes.filter(({ box }) => box.checked).map(({ rider }) => rider.key),
    };
    const problem = validateLeagueInput(input);
    if (problem) { render(problems, notice(problem)); return; }
    render(problems);
    submit.disabled = true;
    submit.textContent = 'Creating…';
    try {
      const league = await createLeague(user, input);
      location.assign(`league.html?id=${encodeURIComponent(league.id)}&created=1`);
    } catch (error) {
      render(problems, notice(friendlyError(error) || 'Could not create the league.'));
      submit.disabled = false;
      submit.textContent = 'Create league';
    }
  });

  return [problems, node];
}

watchUser((user) => {
  showUser(user);
  if (user) setNav({ tabs: [{ label: 'Your leagues', href: 'index.html' }, { label: 'Challenge a friend', href: 'create.html', active: true }] });
  if (user) render(app, heading(), form(user));
  else render(app, heading(), signInCard('Sign in with your Google account to create a league.'));
});
