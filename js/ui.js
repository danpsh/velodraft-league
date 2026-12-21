// Shared page furniture: header, footer, and small DOM helpers.
// Everything is built with textContent, never innerHTML, so names typed by
// players can't inject markup.
import { signIn, signOutUser } from './firebase.js';
import { SEASON, describeLeague } from './league-model.js';
import { watchMessages } from './data.js';
import { unreadCount, chatSeenAt } from './chat-model.js';

// el('a', { class: 'btn', href: '#' }, 'Text', childNode)
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === false || value == null) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function render(container, ...children) {
  container.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
}

export function loading(text = 'Loading') {
  return el('p', { class: 'loading', role: 'status' }, text + '…');
}

export function notice(text, { good = false, action = null } = {}) {
  return el('div', { class: 'notice' + (good ? ' notice--good' : ''), role: good ? 'status' : 'alert' },
    el('span', { class: 'notice__text' }, text), action);
}

// Turns an SDK error into something a player can act on.
// Returns null for things that need no message (they closed the popup).
export function friendlyError(error) {
  const code = (error && error.code) || '';
  console.error(error);
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return null;
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'Sign-in is not enabled for this web address yet.';
    case 'auth/network-request-failed':
    case 'unavailable':
      return 'Could not reach the server. Check your connection and try again.';
    case 'permission-denied':
      return 'You do not have access to that.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

// The name we suggest a player uses: their Google first name.
export function suggestedName(user) {
  const full = (user && user.displayName) || '';
  return full.trim().split(/\s+/)[0] || '';
}

// A "Sign in with Google" button that reports problems into `onError`.
// `next`: a page to go to once signed in (e.g. the create form), so a button
// that says "Challenge a friend" does that rather than landing on the home page.
export function signInButton({ label = 'Sign in with Google', onError = () => {}, kind = 'btn--primary', next = null } = {}) {
  const button = el('button', { class: `btn ${kind}`, type: 'button' }, label);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await signIn();
      if (next) location.assign(next);
    } catch (error) {
      const message = friendlyError(error);
      if (message) onError(message);
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

export async function copyText(text, button) {
  const original = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select and copy';
  }
  setTimeout(() => { button.textContent = original; }, 1800);
}

// One player's coloured dot and name. slot 0 is red, slot 1 is blue.
export function managerTag(player, { large = false } = {}) {
  if (!player) {
    return el('span', { class: 'manager manager--open' + (large ? ' manager--large' : '') },
      el('span', { class: 'dot dot--open', 'aria-hidden': 'true' }), 'Open spot');
  }
  return el('span', { class: 'manager' + (large ? ' manager--large' : '') },
    el('span', { class: `dot dot--${player.slot === 1 ? 1 : 0}`, 'aria-hidden': 'true' }), player.name);
}

export function matchup(players, { large = false } = {}) {
  return el('span', { class: large ? 'versus' : 'matchup' },
    managerTag(players[0], { large }),
    el('span', { class: 'vs' }, 'vs'),
    managerTag(players[1], { large }));
}

export function gameChips(games) {
  return el('span', { class: 'chips' }, games.map((g) => el('span', { class: 'chip' }, g.id === 'uci' ? g.name : g.short)));
}

export function statusBadge(isPending) {
  return el('span', { class: 'status ' + (isPending ? 'status--pending' : 'status--active') },
    isPending ? 'Waiting for your friend' : 'Active');
}

let chipHost = null;
let actionHost = null;
let segHost = null;
let matchHost = null;
let tabsRow = null;
let tabsHost = null;
let noteHost = null;
let navState = { segments: [], tabs: [], note: '', matchup: null };

// Draws the header and footer. Call once per page.
//
// The header is a two-row panel, like the original VeloDraft site:
//   row 1: logo | competition switch | matchup chip | account
//   row 2: page tabs, with a short note at the right
// Pages fill the switch, chip and tabs with setNav() once they know what to show.
export function mountShell() {
  const header = document.getElementById('site-header');
  header.className = 'site-header';
  chipHost = el('div', { class: 'user-chip' });
  actionHost = el('div', { class: 'site-header__action' });
  segHost = el('nav', { class: 'seg', 'aria-label': 'Competitions', hidden: true });
  matchHost = el('div', { class: 'site-header__match' });
  tabsHost = el('nav', { class: 'site-tabs__list', 'aria-label': 'Pages' });
  noteHost = el('span', { class: 'site-tabs__note' });
  tabsRow = el('div', { class: 'site-tabs', hidden: true },
    el('div', { class: 'site-tabs__row' }, tabsHost, noteHost));
  tabsHost.addEventListener('scroll', fadeTabs, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(fadeTabs).observe(tabsHost);
  // The page font loads late and changes how wide the tabs are.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fadeTabs);
  render(header,
    el('div', { class: 'site-header__row' },
      el('a', { class: 'brand', href: 'index.html', 'aria-label': 'VeloDraft home' },
        el('div', { class: 'brand__name' },
          el('img', { src: 'assets/velo-logo.png', alt: 'V' }),
          el('span', {}, 'eloDraft'))),
      segHost,
      el('div', { class: 'site-header__spacer' }),
      matchHost,
      chipHost,
      actionHost),
    tabsRow);

  // Bars pinned under the header need to know how tall it is.
  // On phones the header scrolls away with the page (see the CSS), so a bar
  // pinned "under the header" sits at the very top there.
  const measure = () => document.documentElement.style.setProperty('--header-h',
    `${getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0}px`);
  measure();
  if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(header);

  const footer = document.getElementById('site-footer');
  footer.className = 'site-footer';
  render(footer, el('div', { class: 'site-footer__row' },
    el('span', {}, `© ${new Date().getFullYear()} VeloDraft™ · ${SEASON} season`),
    el('span', { class: 'site-footer__links' },
      el('a', { href: 'about.html' }, 'About'),
      el('a', { href: 'mailto:hello@velodraft.app' }, 'Contact')),
    el('span', { class: 'site-footer__note' }, 'A fan-made game. Not affiliated with the UCI, LRCP or ProCyclingStats. Points data from ProCyclingStats.')));
}

// Phones: fade the right edge of the tabs only while there are more to scroll to.
function fadeTabs() {
  if (!tabsHost) return;
  tabsHost.classList.toggle('site-tabs__list--more', tabsHost.scrollWidth - tabsHost.clientWidth - tabsHost.scrollLeft > 4);
}

// Fills the header's competition switch, matchup chip and page tabs. Each
// argument left out keeps what was there.
//   segments: [{ label, href, active, quiet }]  quiet = not playable yet
//   tabs:     [{ id, label, href, active, badge }]
//   note:     short text at the right of the tabs
//   matchup:  { players, href } for the "● Daniel vs ● Tanner" chip
export function setNav(next = {}) {
  if (!segHost) return;
  navState = { ...navState, ...next };
  const { segments, tabs, note, matchup: chip } = navState;
  render(segHost, segments.map((s) => el('a', {
    class: 'seg__item' + (s.active ? ' seg__item--on' : '') + (s.quiet ? ' seg__item--quiet' : ''),
    href: s.href,
    'aria-current': s.active ? 'page' : null,
    title: s.title || null,
  }, s.label, s.soon ? el('span', { class: 'seg__soon' }, s.soon) : null)));
  segHost.hidden = !segments.length;
  render(tabsHost, tabs.map((t) => el('a', {
    class: 'site-tab' + (t.active ? ' site-tab--on' : ''),
    href: t.href,
    'aria-current': t.active ? 'page' : null,
  }, t.label, t.badge ? el('span', { class: 'site-tab__badge' }, t.badge) : null)));
  render(noteHost, note || null);
  tabsRow.hidden = !tabs.length;
  // Phones show the tabs in one row that scrolls sideways: bring the current
  // tab into view, so "Swaps" isn't cut off at the edge.
  const on = tabsHost.querySelector('.site-tab--on');
  if (on && tabsHost.scrollWidth > tabsHost.clientWidth) {
    // Only as far as needed to show it whole (plus the fade at the edge).
    tabsHost.scrollLeft = Math.max(0, on.offsetLeft + on.offsetWidth - tabsHost.clientWidth + 32);
  }
  fadeTabs();
  render(matchHost, chip
    ? el(chip.href ? 'a' : 'span', { class: 'match-chip', href: chip.href || null, title: chip.href ? 'Your leagues' : null },
      matchup(chip.players))
    : null);
}

// The site's main tabs outside a league. `current` is 'leagues', 'rules' or
// 'example' (or null). Signed out there is no "Your leagues".
// The site's main tabs. The Annual and Grand Tour leagues are hidden for now
// (Dec 2026): the site leads with the UCI Points League and LRCP's league.
export function mainTabs(current, { signedIn = false } = {}) {
  return [
    { label: 'Home', href: signedIn ? 'index.html?home' : 'index.html', active: current === 'home' },
    signedIn ? { label: 'Leagues', href: 'index.html', active: current === 'leagues' } : null,
    { label: 'LRCP', href: 'lrcp.html', active: current === 'lrcp' },
    { label: 'Mock draft', href: 'mock.html', active: current === 'mock' },
    { label: 'Rules', href: 'rules.html', active: current === 'rules' },
  ].filter(Boolean);
}

// Puts "(1) " in front of the browser tab's title while something is
// waiting on you, so a tab left open in the background says so.
export function setYourMove(count) {
  const base = document.title.replace(/^\(\d+\) /, '');
  document.title = count ? `(${count}) ${base}` : base;
}

// Puts a badge on one tab (e.g. "Your pick" on the draft room), or clears it.
export function setTabBadge(id, badge) {
  const tabs = navState.tabs.map((t) => (t.id === id ? { ...t, badge } : t));
  if (tabs.some((t, i) => t.badge !== navState.tabs[i].badge)) setNav({ tabs });
}

// Each Grand Tour's start date, for the competition switch ("Giro May 8").
const GT_STARTS = { giro: 'May 8', tour: 'Jul 2', vuelta: 'Sep 4' };

// The panel inside a league: its competitions in the switch, the matchup
// chip, and the Annual League's pages as tabs. `current` is the page's tab id:
// 'league', 'draft', 'dashboard' or 'transfers'.
export function leagueNav(league, uid, current, { note = '', game = 'annual' } = {}) {
  // A league that plays only the UCI Points League shows its tabs on the
  // overview and chat too.
  if (game === 'annual' && league.games && !league.games.annual && league.games.uci) game = 'uci';
  const view = describeLeague(league, uid);
  const id = encodeURIComponent(league.id);
  const onGame = current !== 'league' && current !== 'chat';
  const segments = view.games.length < 2 ? [] : view.games.map((g) => (g.id === 'uci'
    ? { label: g.short, href: `uci.html?league=${id}`, active: onGame && game === 'uci', title: 'The UCI Points League' }
    : g.id === 'annual'
    ? { label: g.short, href: `annual.html?league=${id}`, active: onGame && game === 'annual', title: 'The season-long Annual League' }
    : { label: g.short, href: `gt.html?league=${id}&game=${g.id}`, active: onGame && game === g.id, title: `${g.name}: starts ${GT_STARTS[g.id] || 'soon'}. The draft runs in the three days before stage 1.` }));
  const tabs = [{ id: 'league', label: 'Overview', href: `league.html?id=${id}`, active: current === 'league' }];
  if (!view.isPending && game === 'uci' && league.games && league.games.uci) {
    tabs.push(
      { id: 'draft', label: 'Draft room', href: `draft.html?league=${id}&game=uci`, active: current === 'draft' },
      { id: 'dashboard', label: 'Dashboard', href: `uci.html?league=${id}`, active: current === 'dashboard' },
    );
  } else if (!view.isPending && game !== 'annual' && league.games && league.games[game]) {
    tabs.push(
      { id: 'draft', label: 'Draft room', href: `draft.html?league=${id}&game=${game}`, active: current === 'draft' },
      { id: 'dashboard', label: 'Dashboard', href: `gt.html?league=${id}&game=${game}`, active: current === 'dashboard' },
      { id: 'transfers', label: 'Swaps', href: `gt-swaps.html?league=${id}&game=${game}`, active: current === 'transfers' },
    );
  } else if (!view.isPending && league.games && league.games.annual) {
    tabs.push(
      { id: 'draft', label: 'Draft room', href: `draft.html?league=${id}`, active: current === 'draft' },
      { id: 'dashboard', label: 'Dashboard', href: `annual.html?league=${id}`, active: current === 'dashboard' },
      { id: 'transfers', label: 'Transfers', href: `transfers.html?league=${id}`, active: current === 'transfers' },
    );
  }
  if (!view.isPending) tabs.push({ id: 'chat', label: 'Chat', href: `chat.html?league=${id}`, active: current === 'chat' });
  setNav({ segments, tabs, note, matchup: { players: view.players, href: 'index.html' } });
  if (!view.isPending && current !== 'chat') watchChatBadge(league.id, uid);
}

// The Chat tab's badge: how many messages your friend has sent since you last
// opened the chat (in this browser). One listener per page.
let chatBadge = null;
function watchChatBadge(leagueId, uid) {
  if (chatBadge && chatBadge.key === `${leagueId}/${uid}`) {
    setTabBadge('chat', chatBadge.badge); // the tabs were just redrawn
    return;
  }
  if (chatBadge) chatBadge.stop();
  const badge = { key: `${leagueId}/${uid}`, badge: null, stop: () => {} };
  chatBadge = badge;
  badge.stop = watchMessages(leagueId, (messages) => {
    const n = unreadCount(messages, uid, chatSeenAt(leagueId, uid));
    badge.badge = n ? el('span', {}, n > 9 ? '9+' : String(n), el('span', { class: 'site-tab__badge-word' }, ' new')) : null; // phones show just the number
    setTabBadge('chat', badge.badge);
  }, () => { badge.badge = null; setTabBadge('chat', null); });
}

// Updates the header for the signed-in user (or nobody).
export function showUser(user) {
  if (!chipHost) return;
  render(actionHost);
  if (!user) {
    render(chipHost);
    setNav({ segments: [], tabs: [], note: '', matchup: null });
    return;
  }
  render(chipHost,
    el('span', { class: 'user-chip__name', title: user.email || '' }, user.displayName || user.email || 'Signed in'),
    el('button', { class: 'btn btn--small', type: 'button', onclick: () => signOutUser() }, 'Sign out'));
}

// The card shown on pages that need an account when nobody is signed in.
export function signInCard(text) {
  const problems = el('div');
  return el('div', {},
    problems,
    el('div', { class: 'card' },
      el('p', { class: 'card__label' }, 'Sign in'),
      el('p', { class: 'card__text' }, text),
      signInButton({ onError: (message) => render(problems, notice(message)) })));
}

// One rider in a list to pick from (draft room, transfers):
//   rank | name, with the team under it | points, with a note under them | button
// `flag` ({ kind, label }) adds a tag such as "Suspended"; `warning` is a
// line shown under the name, e.g. before confirming a flagged pick.
export function riderRow({ rank = '', name, team = '', pts = 0, note = '', action, flag = null, warning = '', onName = null, open = false, details = null }) {
  // With onName, the name is a button that opens the rider's card (details).
  const label = onName
    ? el('button', { class: 'rider-row__name-btn', type: 'button', 'aria-expanded': open ? 'true' : 'false', title: 'Show his UCI points by season', onclick: onName }, name)
    : name;
  return el('li', { class: 'rider-row' + (warning ? ' rider-row--warned' : '') },
    el('span', { class: 'rider-row__rank' }, rank === '' ? '' : String(rank)),
    el('span', { class: 'rider-row__main' },
      el('span', { class: 'rider-row__name' }, label,
        flag && flag.kind === 'suspended' ? el('span', { class: `rider-flag rider-flag--${flag.kind}` }, flag.label) : null),
      el('span', { class: 'rider-row__team' + (team ? '' : ' rider-row__team--none') }, team || 'No 2027 team listed')),
    el('span', { class: 'rider-row__pts' },
      el('span', { class: 'rider-row__num' }, pts ? Math.round(pts).toLocaleString('en-US') : '–'),
      note ? el('span', { class: 'rider-row__note' }, note) : null),
    action,
    warning ? el('span', { class: 'rider-row__warn', role: 'alert' }, warning) : null,
    open && details ? details : null);
}

// The column labels above a riderRow list.
export function riderListHead(pointsLabel) {
  return el('div', { class: 'rider-head', 'aria-hidden': 'true' },
    el('span', {}, ''), el('span', {}, 'Rider'), el('span', { class: 'rider-head__pts' }, pointsLabel), el('span', {}, ''));
}

// A button at the right of the header, e.g. Sign in on the welcome page.
export function setHeaderAction(node) {
  if (actionHost) render(actionHost, node || null);
}
