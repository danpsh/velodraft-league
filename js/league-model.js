// League data shapes and rules of thumb, with no Firebase imports, so the
// site and the automated tests build exactly the same documents.
// firestore.rules validates these shapes; keep the two in step.

export const SEASON = 2027;

export const LIMITS = { leagueName: 60, managerName: 24 };

// The competitions a league can play. Since Dec 2026 new leagues play the
// UCI Points League only: the others are kept for leagues that already play
// them (`hidden` leaves them off the create page).
export const GAMES = [
  {
    id: 'uci',
    name: 'UCI Points League',
    short: 'UCI',
    note: 'Every UCI point your riders earn in 2027 counts, in any race.',
    draft: 'Draft any time: 30 riders each, no add/drops.',
  },
  {
    id: 'giro',
    name: "Giro d'Italia",
    short: 'Giro',
    note: 'Stage results, the GC standings and the jerseys all score.',
    draft: 'Draft in the three days before stage 1, once the start list is out.',
  },
  {
    id: 'tour',
    name: 'Tour de France',
    short: 'Tour',
    note: 'Stage results, the GC standings and the jerseys all score.',
    draft: 'Draft in the three days before stage 1, once the start list is out.',
  },
  {
    id: 'vuelta',
    name: 'Vuelta a España',
    short: 'Vuelta',
    note: 'Stage results, the GC standings and the jerseys all score.',
    draft: 'Draft in the three days before stage 1, once the start list is out.',
  },
  {
    id: 'annual',
    name: 'Annual League',
    short: 'Annual',
    note: 'The whole season, 60 races. A win is worth 30, 20 or 10 points by tier, and the top 10 score.',
    draft: 'Draft any time: 30 riders each, three swaps before each Grand Tour. Riders score from the day after your draft starts.',
  },
];

// Riders a league can choose to leave out of its drafts, stored on the league
// as a list of rider keys (the name without accents, in lower case). The
// first league left out Tadej Pogačar because one rider that far ahead makes
// the coin flip for first pick worth too much. firestore.rules has the same
// list of allowed keys.
export const EXCLUDABLE_RIDERS = [
  { key: 'tadej pogacar', name: 'Tadej Pogačar' },
];

// Keeps only keys that are on the list above, in list order.
export function normalizeExcluded(keys) {
  const chosen = new Set(Array.isArray(keys) ? keys : []);
  return EXCLUDABLE_RIDERS.filter((r) => chosen.has(r.key)).map((r) => r.key);
}

// The excluded riders of a league (older leagues have none recorded).
export function excludedRiders(league) {
  const keys = new Set((league && league.excluded) || []);
  return EXCLUDABLE_RIDERS.filter((r) => keys.has(r.key));
}

// One line for the league and invite pages, or '' when nobody is left out.
export function excludedSummary(league) {
  const names = excludedRiders(league).map((r) => r.name);
  if (!names.length) return '';
  return `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} left out of this league's drafts.`;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const CODE_LENGTH = 24;

// Trim, collapse runs of whitespace, and cap the length.
export function cleanName(value, maxLength) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

// A long random code for the invite link. Look-alike characters (0/O, 1/l/I)
// are left out so a code read aloud or retyped still works.
export function newInviteCode(getRandomValues = (a) => crypto.getRandomValues(a)) {
  const limit = 256 - (256 % CODE_ALPHABET.length); // reject above this to avoid bias
  let code = '';
  while (code.length < CODE_LENGTH) {
    const bytes = getRandomValues(new Uint8Array(CODE_LENGTH * 2));
    for (const b of bytes) {
      if (b < limit && code.length < CODE_LENGTH) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    }
  }
  return code;
}

// Turn a list or map of selected competition ids into the stored map.
export function normalizeGames(selected) {
  const on = Array.isArray(selected)
    ? new Set(selected)
    : new Set(Object.keys(selected || {}).filter((k) => selected[k]));
  const games = {};
  for (const g of GAMES) games[g.id] = on.has(g.id);
  return games;
}

// All three games are on offer (Dec 2026): the UCI Points League first, then
// the Annual League and the Grand Tours. Set to false to show only leagues
// that play the UCI Points League.
export const SHOW_OLD_FORMATS = true;
export const isShownLeague = (league) => SHOW_OLD_FORMATS || !!(league && league.games && league.games.uci);

// The competitions a new league can choose, UCI Points League first.
const OFFER_ORDER = ['uci', 'annual', 'giro', 'tour', 'vuelta'];
export const OPEN_GAMES = GAMES.filter((g) => !g.hidden)
  .sort((a, b) => OFFER_ORDER.indexOf(a.id) - OFFER_ORDER.indexOf(b.id));

export function hasAnyGame(games) {
  return GAMES.some((g) => games && games[g.id] === true);
}

export function selectedGames(games) {
  return GAMES.filter((g) => games && games[g.id] === true);
}

// Returns a message for the first problem, or null when the input is fine.
// A league named for its players: "Daniel vs …" until the friend joins, then
// "Daniel vs Tanner". The stored name keeps the "vs …" ending; the site shows
// leagueTitle(), so nobody has to type a name and nothing needs rewriting
// when the friend joins.
export const AUTO_NAME_END = ' vs …';
export function autoLeagueName(managerName) {
  return `${cleanName(managerName, LIMITS.managerName)}${AUTO_NAME_END}`;
}
export function leagueTitle(league) {
  const name = (league && league.name) || '';
  if (!name.endsWith(AUTO_NAME_END)) return name;
  const players = Object.values((league && league.members) || {}).sort((a, b) => a.slot - b.slot);
  return players.length === 2 ? `${players[0].name} vs ${players[1].name}` : name;
}

export function validateLeagueInput({ leagueName, managerName, games }) {
  if (!cleanName(leagueName, LIMITS.leagueName)) return 'Give your league a name.';
  if (!cleanName(managerName, LIMITS.managerName)) return 'Enter the name you want to play under.';
  if (!hasAnyGame(games)) return 'Pick at least one competition.';
  return null;
}

// The league document written when a league is created.
export function buildLeague({ uid, leagueName, managerName, games, excluded, inviteCode, now }) {
  return {
    name: cleanName(leagueName, LIMITS.leagueName),
    ownerId: uid,
    memberIds: [uid],
    members: { [uid]: { name: cleanName(managerName, LIMITS.managerName), slot: 0 } },
    games: normalizeGames(games),
    excluded: normalizeExcluded(excluded),
    season: SEASON,
    status: 'pending',
    inviteCode,
    createdAt: now,
  };
}

// The public preview shown to whoever opens the invite link.
export function buildInvite({ uid, leagueId, leagueName, managerName, games, excluded, now }) {
  return {
    leagueId,
    leagueName: cleanName(leagueName, LIMITS.leagueName),
    ownerName: cleanName(managerName, LIMITS.managerName),
    games: normalizeGames(games),
    excluded: normalizeExcluded(excluded),
    season: SEASON,
    createdBy: uid,
    createdAt: now,
  };
}

// The update the second player writes to take the open spot.
export function buildJoin({ uid, managerName, inviteCode, now, arrayUnion }) {
  return {
    memberIds: arrayUnion(uid),
    [`members.${uid}`]: { name: cleanName(managerName, LIMITS.managerName), slot: 1 },
    status: 'active',
    joinedWith: inviteCode,
    joinedAt: now,
  };
}

// A league as one player sees it.
export function describeLeague(league, uid) {
  const members = league.members || {};
  const players = (league.memberIds || [])
    .map((id) => ({ uid: id, name: members[id]?.name || 'Player', slot: members[id]?.slot ?? 0 }))
    .sort((a, b) => a.slot - b.slot);
  return {
    players,
    me: players.find((p) => p.uid === uid) || null,
    opponent: players.find((p) => p.uid !== uid) || null,
    isOwner: league.ownerId === uid,
    isPending: league.status === 'pending',
    games: selectedGames(league.games),
  };
}

// The link the owner sends. `pageUrl` is any page of the site.
export function inviteUrl(code, pageUrl) {
  const url = new URL('join.html', pageUrl);
  url.searchParams.set('code', code);
  return url.toString();
}

// The invite code in what someone pasted: a whole invite link, or just the
// code. Returns '' when it is neither.
export function inviteCodeFrom(text) {
  const value = String(text ?? '').trim();
  let code = value;
  const found = value.match(/[?&]code=([^&#\s]+)/);
  if (found) code = decodeURIComponent(found[1]);
  code = code.replace(/\s+/g, '');
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : '';
}
