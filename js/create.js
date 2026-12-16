// Create a league: your name, what you'll play, then the invite link.
import { watchUser } from './firebase.js';
import { createLeague } from './data.js';
import {
  GAMES, LIMITS, SEASON, EXCLUDABLE_RIDERS, cleanName, validateLeagueInput, autoLeagueName,
} from './league-model.js';
import {
  el, render, notice, friendlyError, mountShell, showUser, signInCard, suggestedName, setNav, mainTabs,
} from './ui.js';

const app = document.getElementById('app');
mountShell();

function heading() {
  return el('div', { class: 'page-head' },
    el('div', {},
      el('p', { class: 'eyebrow' }, `${SEASON} season · 1-on-1`),
      el('h1', { class: 'title' }, 'Challenge a friend'),
      el('p', { class: 'lede' }, 'Pick what you’ll play, then send your friend the invite link.')));
}

// When each competition runs or drafts, for its card.
const GAME_DATES = {
  giro: 'May 8 – 30 · draft late April',
  tour: 'Jul 2 – 25 · draft late June',
  vuelta: 'Sep 4 – 26 · draft late August',
  annual: 'Optional · 60 races · draft Jan 8 – 17',
};

// One short screen: your name, what you'll play, the draft list, and (tucked
// away) an optional league name. Nothing is ticked for you.
function form(user) {
  const problems = el('div');
  const managerName = el('input', {
    class: 'input', id: 'manager-name', type: 'text', maxlength: LIMITS.managerName,
    required: true, autocomplete: 'nickname', value: suggestedName(user),
  });
  const leagueName = el('input', {
    class: 'input', id: 'league-name', type: 'text', maxlength: LIMITS.leagueName,
    autocomplete: 'off', placeholder: 'Daniel vs Tanner',
  });
  const autoNote = el('p', { class: 'field__hint' });
  const showAuto = () => {
    const name = cleanName(managerName.value, LIMITS.managerName) || 'You';
    autoNote.textContent = `Leave it empty and it’s named for you both: “${name} vs …”, then “${name} vs Tanner” once your friend joins.`;
  };
  managerName.addEventListener('input', showAuto);
  showAuto();
  const boxes = GAMES.map((game) => {
    // Nothing is ticked: you choose.
    const box = el('input', { type: 'checkbox', name: 'games', value: game.id });
    return { game, box };
  });
  const excludeBoxes = EXCLUDABLE_RIDERS.map((rider) => {
    const box = el('input', { type: 'checkbox', name: 'excluded', value: rider.key });
    return { rider, box };
  });
  const submit = el('button', { class: 'btn btn--primary btn--wide', type: 'submit' }, 'Create and get invite link');
  // A problem shows next to the field it is about.
  const nameProblem = el('div');
  const managerProblem = el('div');
  const gamesProblem = el('div');

  const node = el('form', { class: 'card setup', novalidate: true },
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'manager-name' }, 'Your name'),
      managerProblem,
      managerName,
      el('p', { class: 'field__hint' }, 'This is what your friend sees.')),
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'What will you play?'),
      gamesProblem,
      el('div', { class: 'game-cards' }, boxes.map(({ game, box }) =>
        el('label', { class: `game-card game-card--${game.id}` }, box,
          el('span', { class: 'game-card__name' }, game.id === 'annual' ? 'Season-long' : game.short),
          el('span', { class: 'game-card__when' }, GAME_DATES[game.id]))))),
    el('fieldset', { class: 'fieldset' },
      el('legend', {}, 'Draft list'),
      el('div', { class: 'checks' }, excludeBoxes.map(({ rider, box }) =>
        el('label', { class: 'check' }, box,
          el('span', {},
            el('span', { class: 'check__name' }, `Leave out ${rider.name}`),
            el('span', { class: 'check__note' }, 'He scored far more than anyone last season, so whoever picks first could start well ahead.'))))),
      el('p', { class: 'field__hint' }, 'Set when you create the league.')),
    el('details', { class: 'setup-more' },
      el('summary', {}, 'League name', el('span', { class: 'setup-more__summary' }, 'optional')),
      el('div', { class: 'field' },
        el('label', { class: 'field__label visually-hidden', for: 'league-name' }, 'League name (optional)'),
        nameProblem,
        leagueName,
        autoNote)),
    el('div', { class: 'form-actions' },
      submit,
      el('a', { class: 'btn btn--quiet', href: 'index.html' }, 'Cancel')));

  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = {
      leagueName: cleanName(leagueName.value, LIMITS.leagueName) || autoLeagueName(managerName.value),
      managerName: cleanName(managerName.value, LIMITS.managerName),
      games: Object.fromEntries(boxes.map(({ game, box }) => [game.id, box.checked])),
      excluded: excludeBoxes.filter(({ box }) => box.checked).map(({ rider }) => rider.key),
    };
    const problem = validateLeagueInput(input);
    [problems, nameProblem, managerProblem, gamesProblem].forEach((host) => render(host));
    if (problem) {
      const [host, focus] = /league a name/.test(problem) ? [nameProblem, leagueName]
        : /play under/.test(problem) ? [managerProblem, managerName]
          : /at least one/.test(problem) ? [gamesProblem, boxes[0].box] : [problems, null];
      render(host, notice(problem));
      if (focus) focus.focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Creating…';
    try {
      const league = await createLeague(user, input);
      location.assign(`league.html?id=${encodeURIComponent(league.id)}&created=1`);
    } catch (error) {
      render(problems, notice(friendlyError(error) || 'Could not create the league.'));
      submit.disabled = false;
      submit.textContent = 'Create and get invite link';
    }
  });

  return [problems, node];
}

watchUser((user) => {
  showUser(user);
  if (user) setNav({ tabs: mainTabs(null, { signedIn: true }) });
  if (user) render(app, heading(), form(user));
  else render(app, heading(), signInCard('Sign in with your Google account to create a league.'));
});
