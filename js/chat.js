// League chat: the two players' messages, with VeloDraft posting each race's
// result into it once the Annual draft is done. Only the two players can read
// it (see firestore.rules).
import { watchUser } from './firebase.js';
import { getLeague, watchMessages, sendMessage, deleteMessage } from './data.js';
import { describeLeague } from './league-model.js';
import { raceLabel } from './dashboard-model.js';
import { loadRaceResults } from './league-results.js';
import {
  cleanMessage, resultPosts, mergeFeed, markChatSeen, chatDay, MESSAGE_MAX,
} from './chat-model.js';
import {
  el, render, loading, notice, friendlyError, mountShell, showUser, signInCard, leagueNav,
} from './ui.js';

const app = document.getElementById('app');
const leagueId = new URLSearchParams(location.search).get('league');
mountShell();

const state = { user: null, league: null, players: [], messages: [], posts: [], armed: null, sending: false };
let stopWatching = null;
let ui = null;

const nameOf = (uid) => {
  const p = state.players.find((x) => x.uid === uid);
  return p ? p.name : 'Player';
};
const slotOf = (uid) => {
  const p = state.players.find((x) => x.uid === uid);
  return p ? p.slot : 0;
};
const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function messageItem(m) {
  const mine = m.uid === state.user.uid;
  const armed = state.armed === m.id;
  const del = mine && !m.pending
    ? el('button', {
      class: 'chat-msg__delete' + (armed ? ' chat-msg__delete--armed' : ''),
      type: 'button',
      'aria-label': armed ? 'Tap again to delete this message' : 'Delete this message',
      onclick: () => {
        if (!armed) { state.armed = m.id; paint(); return; }
        state.armed = null;
        deleteMessage(state.league.id, m.id).catch((error) => showProblem(friendlyError(error) || 'Could not delete that message.'));
      },
    }, armed ? 'Delete?' : 'Delete')
    : null;
  return el('li', { class: `chat-msg chat-msg--${mine ? 'mine' : 'theirs'} chat-msg--p${slotOf(m.uid) === 1 ? 1 : 0}` + (m.pending ? ' chat-msg--pending' : '') },
    el('div', { class: 'chat-msg__bubble' }, m.text),
    el('div', { class: 'chat-msg__meta' },
      el('span', {}, `${mine ? 'You' : nameOf(m.uid)} · ${m.pending ? 'Sending…' : time(m.at)}`),
      del));
}

function postItem(p) {
  const winner = state.players.find((x) => x.uid === p.winner);
  return el('li', { class: 'chat-post' + (winner ? ` chat-post--p${winner.slot === 1 ? 1 : 0}` : '') },
    el('span', { class: 'chat-post__from' }, 'VeloDraft'),
    el('span', { class: 'chat-post__race' }, p.race),
    el('span', { class: 'chat-post__text' }, p.text));
}

function paint() {
  if (!ui) return;
  const feed = mergeFeed(state.messages, state.posts);
  const nearBottom = ui.list.scrollHeight - ui.list.scrollTop - ui.list.clientHeight < 80;
  const items = [];
  let day = null;
  for (const item of feed) {
    const d = chatDay(item.sortAt);
    if (d !== day) { day = d; items.push(el('li', { class: 'chat-day', role: 'presentation' }, el('span', {}, d))); }
    items.push(item.kind === 'message' ? messageItem(item) : postItem(item));
  }
  render(ui.list, items.length ? items : el('li', { class: 'chat-empty' },
    el('p', {}, 'No messages yet.'),
    el('p', {}, `Say hello to ${state.players.filter((p) => p.uid !== state.user.uid).map((p) => p.name)[0] || 'your friend'}. Once the season starts, VeloDraft posts each race result here too.`)));
  if (nearBottom || !ui.painted) ui.list.scrollTop = ui.list.scrollHeight;
  ui.painted = true;
  const last = state.messages[state.messages.length - 1];
  if (last && document.visibilityState === 'visible') markChatSeen(state.league.id, state.user.uid, last.at);
}

function showProblem(message) {
  if (ui) render(ui.problems, message ? notice(message) : null);
}

function composer() {
  const input = el('textarea', {
    class: 'input chat-input', id: 'chat-input', rows: 1, maxlength: MESSAGE_MAX,
    placeholder: 'Message your friend', 'aria-label': 'Message',
  });
  const count = el('span', { class: 'chat-count', 'aria-live': 'polite' });
  const button = el('button', { class: 'btn btn--primary chat-send', type: 'submit' }, 'Send');
  const grow = () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    const left = MESSAGE_MAX - input.value.length;
    count.textContent = left <= 60 ? `${left} left` : '';
  };
  const form = el('form', { class: 'chat-compose' }, input, count, button);
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = cleanMessage(input.value);
    if (!text || state.sending) return;
    state.sending = true;
    button.disabled = true;
    try {
      await sendMessage(state.league.id, state.user.uid, text);
      input.value = '';
      grow();
      showProblem(null);
    } catch (error) {
      showProblem(friendlyError(error) || 'Could not send that message. Try again.');
    } finally {
      state.sending = false;
      button.disabled = false;
      input.focus();
    }
  });
  return form;
}

async function open(user) {
  render(app, loading('Loading the chat'));
  try {
    const league = await getLeague(leagueId);
    if (!league) {
      render(app,
        notice('This league does not exist, or you are not one of its two players.'),
        el('a', { class: 'btn', href: 'index.html' }, 'Your leagues'));
      return;
    }
    state.user = user;
    state.league = league;
    state.players = describeLeague(league, user.uid).players;
    document.title = `${league.name} · Chat · VeloDraft League`;
    leagueNav(league, user.uid, 'chat');

    if (league.memberIds.length !== 2) {
      render(app, el('section', { class: 'card' },
        el('p', { class: 'card__label' }, 'Chat'),
        el('p', { class: 'card__text' }, 'The chat opens when your friend joins the league.'),
        el('a', { class: 'btn', href: `league.html?id=${encodeURIComponent(league.id)}` }, 'Back to the league')));
      return;
    }

    const list = el('ol', { class: 'chat-list', 'aria-live': 'polite', 'aria-label': 'Messages' });
    ui = { list, problems: el('div'), painted: false };
    render(app,
      el('section', { class: 'chat' },
        el('div', { class: 'chat__head' },
          el('h1', { class: 'chat__title' }, league.name),
          el('p', { class: 'chat__note' }, 'Only the two of you can see this chat.')),
        ui.problems,
        list,
        composer()));
    paint();

    stopWatching = watchMessages(league.id, (messages) => {
      state.messages = messages;
      if (state.armed && !messages.some((m) => m.id === state.armed)) state.armed = null;
      paint();
    }, (error) => showProblem(friendlyError(error) || 'The chat could not be loaded.'));

    // Race results are extras: the chat works without them.
    loadRaceResults(league, state.players).then(({ results, races }) => {
      state.posts = resultPosts(results, state.players, (race) => raceLabel(race, races));
      paint();
    }).catch((error) => console.error(error));
  } catch (error) {
    render(app, notice(friendlyError(error) || 'Could not load the chat.',
      { action: el('button', { class: 'btn btn--small', type: 'button', onclick: () => open(user) }, 'Retry') }));
  }
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') paint(); });

watchUser((user) => {
  showUser(user);
  if (stopWatching) { stopWatching(); stopWatching = null; }
  ui = null;
  if (!leagueId) {
    render(app, notice('That link is missing its league.'), el('a', { class: 'btn', href: 'index.html' }, 'Home'));
  } else if (user) {
    open(user);
  } else {
    render(app, signInCard('Sign in to see your league chat.'));
  }
});
