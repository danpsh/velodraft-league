// Create a league: your name, what you'll play, then the invite link.
import { gameOffer } from './game-offer.js';
import { watchUser } from './firebase.js';
import { createLeague } from './data.js';
import {
  OPEN_GAMES, LIMITS, SEASON, cleanName, validateLeagueInput, autoLeagueName,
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
      el('p', { class: 'lede' }, 'Pick a game, choose your name, then send your friend the invite link. Start with the UCI Points League: 30 riders each, every 2027 UCI point counts.')));
}

// When each competition runs or drafts, for its card.
const GAME_DATES = {
  uci: ['Every 2027 UCI point', 'Draft any time'],
  giro: ['May 8 – 30', 'Draft May 5 – 8'],
  tour: ['Jul 2 – 25', 'Draft Jun 29 – Jul 2'],
  vuelta: ['Sep 4 – 26', 'Draft Sep 1 – 4'],
  annual: ['60 races · stage results', 'Draft any time from Jan 8'],
};

// One short screen: your name, what you'll play, and (tucked away) an
// optional league name. The UCI Points League starts ticked. Who is left out of a
// draft (Pogačar) is chosen in the draft room.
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
  // With one competition on offer it is simply shown, already chosen. With
  // several, the UCI Points League starts ticked and you add or swap others.
  // A competition whose draft has closed can't be chosen any more.
  const only = OPEN_GAMES.length === 1;
  const boxes = OPEN_GAMES.map((game) => {
    // Grand Tours are greyed out until their drafts open; a league can add
    // them later from its own page.
    const offer = gameOffer(game.id);
    const closed = offer.state !== 'open';
    const box = el('input', { type: 'checkbox', name: 'games', value: game.id, disabled: closed, checked: only || game.id === 'uci', hidden: only });
    return { game, box, closed, offer };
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
    el('fieldset', { class: 'fieldset', hidden: only },
      el('legend', {}, only ? 'What you’ll play' : 'What will you play?'),
      gamesProblem,
      el('div', { class: 'game-cards' }, boxes.map(({ game, box, closed, offer }) =>
        el('label', { class: `game-card game-card--${game.id}${closed ? ' game-card--closed' : ''}` }, box,
          el('span', { class: 'game-card__name' }, game.id === 'annual' ? 'Annual League' : game.id === 'uci' ? 'UCI Points League' : game.short),
          closed
            ? [el('span', { class: 'game-card__when' }, offer.note || 'Not open'),
              offer.state === 'soon' ? el('span', { class: 'game-card__when' }, GAME_DATES[game.id][0]) : null]
            : GAME_DATES[game.id].map((line) => el('span', { class: 'game-card__when' }, line)))))),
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
      // Who is left out is chosen in each draft room, not here.
      excluded: [],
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
