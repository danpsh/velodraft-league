// Join page: what an invite link opens. Shows who invited you, then lets a
// signed-in player take the league's open spot.
import { watchUser } from './firebase.js';
import { getInvite, getLeague, joinLeague } from './data.js';
import { loadRaceCalendar } from './feed.js';
import { deadlineCard, howSteps } from './pitch.js';
import { uciSteps, lrcpTeaser } from './uci-pitch.js';
import { LIMITS, cleanName, selectedGames, excludedSummary, inviteCodeFrom } from './league-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInButton,
  suggestedName, gameChips,
} from './ui.js';

const app = document.getElementById('app');
// "Daniel vs …" reads as "Daniel vs you" to the person invited.
const inviteTitle = (invite) => String(invite.leagueName || '').replace(/ vs …$/, ' vs you');
const code = (new URLSearchParams(location.search).get('code') || '').trim();
mountShell();

const USED = 'This invite has already been used: a league only has two spots. You can start your own league and send the invite link yourself.';

let invitePromise = null;
function loadInvite() {
  if (!invitePromise) invitePromise = getInvite(code);
  return invitePromise;
}

// The invite as a welcome page: who challenged you, what you would play, the
// next deadline and how a season works. `action` is what you can do now:
// sign in, choose your name and join, or open a league you are already in.
function welcomePage(invite, problems, ...action) {
  app.className = 'page page--bleed';
  const owner = invite.ownerName || 'Your friend';
  const playsGt = ['giro', 'tour', 'vuelta'].some((g) => invite.games && invite.games[g]);
  // The UCI Points League (every league made since Dec 2026) has its own pitch.
  const uci = !!(invite.games && invite.games.uci) && !playsGt && !(invite.games && invite.games.annual);
  const deadline = uci ? null : deadlineCard({ annual: !playsGt, label: playsGt ? 'Next Grand Tour' : 'Next deadline' });
  if (deadline) loadRaceCalendar().then((c) => (c ? deadline.paint(c.races) : deadline.fallback()), () => deadline.fallback());
  const summary = excludedSummary(invite);
  return [
    el('section', { class: 'home-band home-band--paper invite-band' },
      el('div', { class: 'home-wrap home-hero' },
        el('div', { class: 'home-hero__pitch' },
          el('p', { class: 'home-eyebrow' }, `You're invited · ${inviteTitle(invite)}`),
          el('h1', { class: 'home-title' },
            el('span', {}, `${owner} challenged you.`), ' ',
            el('span', { class: 'home-title__mark' }, uci ? 'Every point counts.' : 'Every stage counts.')),
          el('p', { class: 'home-lede' },
            uci
              ? `${owner} wants to play you head to head on VeloDraft. You each draft 30 riders, no add/drops, and every UCI point they earn in 2027 counts for whoever owns the rider.`
              : playsGt
              ? `${owner} wants to play you head to head on VeloDraft. You each draft your own riders for each Grand Tour, and every stage, the GC and the jerseys score for whoever owns the rider.`
              : `${owner} wants to play you head to head on VeloDraft. You each draft your own riders, and every top-10 finish scores for whoever owns the rider, all season.`),
          el('div', { class: 'invite-panel' },
            el('p', { class: 'invite-panel__label' }, 'You would play'),
            el('p', { class: 'invite-panel__games' }, gameChips(selectedGames(invite.games))),
            summary ? el('p', { class: 'invite-panel__note' }, summary) : null,
            problems,
            action),
          el('p', { class: 'home-note' }, 'Not sure yet? ', uci
            ? el('a', { href: 'lrcp.html' }, 'See how LRCP’s league is going first.')
            : el('a', { href: playsGt ? 'gt.html?example' : 'annual.html?example' }, 'Look around an example league first.'))),
        uci ? lrcpTeaser() : deadline.card)),
    el('section', { class: 'home-band home-band--ink', 'aria-label': 'How it works' },
      el('div', { class: 'home-wrap' }, (uci ? uciSteps : howSteps)({
        first: { title: 'Accept the challenge', text: `Sign in with Google and pick the name ${owner} will see. That's it: no forms, no payment.` },
      }))),
  ];
}

function joinForm(invite, user, problems) {
  const managerName = el('input', {
    class: 'input', id: 'manager-name', type: 'text', maxlength: LIMITS.managerName,
    required: true, autocomplete: 'nickname', value: suggestedName(user),
  });
  const submit = el('button', { class: 'btn btn--primary btn--big', type: 'submit' }, 'Accept the challenge');
  const node = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'manager-name' }, 'Your name in this league'),
      managerName,
      el('p', { class: 'field__hint' }, `This is what ${invite.ownerName} sees.`)),
    el('div', { class: 'form-actions' }, submit));

  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = cleanName(managerName.value, LIMITS.managerName);
    if (!name) { render(problems, notice('Enter the name you want to play under.')); return; }
    render(problems);
    submit.disabled = true;
    submit.textContent = 'Joining…';
    try {
      await joinLeague(user, { leagueId: invite.leagueId, inviteCode: invite.code, managerName: name });
      location.assign(`league.html?id=${encodeURIComponent(invite.leagueId)}&joined=1`);
    } catch (error) {
      if (error && error.code === 'permission-denied') {
        // The spot is taken: nothing left to do with this form.
        render(problems);
        render(node,
          notice(USED),
          el('div', { class: 'form-actions' },
            el('a', { class: 'btn btn--primary', href: 'create.html' }, 'Challenge a friend'),
            el('a', { class: 'btn', href: 'index.html' }, 'Your leagues')));
        return;
      }
      render(problems, notice(friendlyError(error) || 'Could not join the league.'));
      submit.disabled = false;
      submit.textContent = 'Accept the challenge';
    }
  });
  return node;
}

// Without a code in the address: a box to paste the invite link or code.
function codeCard() {
  const input = el('input', {
    class: 'input', id: 'invite-code', type: 'text', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'Paste the invite link or code',
  });
  const hint = el('p', { class: 'field__hint', id: 'invite-code-hint' }, 'Your friend’s invite link ends in a 24-letter code. Either one works.');
  input.setAttribute('aria-describedby', 'invite-code-hint');
  const form = el('form', { class: 'stack stack--tight', novalidate: true },
    el('label', { class: 'field__label', for: 'invite-code' }, 'Invite link or code'),
    input, hint,
    el('div', {}, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Open the invite')));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const found = inviteCodeFrom(input.value);
    if (!found) {
      hint.textContent = 'That is not an invite link or code. Copy the whole link your friend sent and paste it here.';
      hint.classList.add('field__hint--error');
      input.focus();
      return;
    }
    location.href = `join.html?code=${encodeURIComponent(found)}`;
  });
  return el('section', { class: 'card' },
    el('p', { class: 'card__label' }, 'Join a league'),
    el('h1', { class: 'card__title' }, 'Got an invite?'),
    el('p', { class: 'card__text' }, 'Open the link your friend sent you, or paste it below.'),
    form);
}

async function show(user) {
  showUser(user);
  if (!code) {
    app.className = 'page page--narrow';
    render(app, codeCard());
    return;
  }
  app.className = 'page page--narrow';
  render(app, loading('Opening your invite'));
  const problems = el('div');
  try {
    const invite = await loadInvite();
    if (!invite) {
      render(app,
        notice('This invite link is not valid. The league may have been deleted. Ask your friend for a new link.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Home'));
      return;
    }
    document.title = `Join ${inviteTitle(invite)} · VeloDraft League`;

    if (!user) {
      render(app, welcomePage(invite, problems,
        signInButton({
          label: 'Sign in with Google to join',
          kind: 'btn--primary btn--big',
          onError: (message) => render(problems, notice(message)),
        })));
      return;
    }

    // Only the league's players can read it, so a successful read means
    // this person is already in (the owner, or a joiner coming back).
    const league = await getLeague(invite.leagueId);
    if (league) {
      const mine = league.ownerId === user.uid;
      render(app, welcomePage(invite, problems,
        el('p', { class: 'invite-panel__text' }, mine
          ? 'This is your own league. Send this link to your friend.'
          : 'You have already joined this league.'),
        el('a', { class: 'btn btn--primary', href: `league.html?id=${encodeURIComponent(league.id)}` }, 'Open league')));
      return;
    }

    render(app, welcomePage(invite, problems, joinForm(invite, user, problems)));
  } catch (error) {
    invitePromise = null;
    render(app, notice(friendlyError(error) || 'Could not open the invite.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => show(user) }, 'Retry') }));
  }
}

watchUser(show);
