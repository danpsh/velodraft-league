// Shared page furniture: header, footer, and small DOM helpers.
// Everything is built with textContent, never innerHTML, so names typed by
// players can't inject markup.
import { signIn, signOutUser } from './firebase.js';
import { SEASON } from './league-model.js';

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
export function signInButton({ label = 'Sign in with Google', onError = () => {}, kind = 'btn--primary' } = {}) {
  const button = el('button', { class: `btn ${kind}`, type: 'button' }, label);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await signIn();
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
  return el('span', { class: 'chips' }, games.map((g) => el('span', { class: 'chip' }, g.short)));
}

export function statusBadge(isPending) {
  return el('span', { class: 'status ' + (isPending ? 'status--pending' : 'status--active') },
    isPending ? 'Waiting for opponent' : 'Active');
}

let chipHost = null;

// Draws the header and footer. Call once per page.
export function mountShell() {
  const header = document.getElementById('site-header');
  header.className = 'site-header';
  chipHost = el('div', { class: 'user-chip' });
  render(header, el('div', { class: 'site-header__row' },
    el('a', { class: 'brand', href: 'index.html', 'aria-label': 'VeloDraft home' },
      el('div', { class: 'brand__name' },
        el('img', { src: 'assets/velo-logo.png', alt: 'V' }),
        el('span', {}, 'eloDraft')),
      el('div', { class: 'brand__sub' }, `${SEASON} League`)),
    el('div', { class: 'site-header__spacer' }),
    chipHost));

  const footer = document.getElementById('site-footer');
  footer.className = 'site-footer';
  render(footer, el('div', { class: 'site-footer__row' }, `VeloDraft League · ${SEASON} season`));
}

// Updates the header for the signed-in user (or nobody).
export function showUser(user) {
  if (!chipHost) return;
  if (!user) { render(chipHost); return; }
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
