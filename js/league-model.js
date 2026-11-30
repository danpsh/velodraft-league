// League data shapes and rules of thumb, with no Firebase imports, so the
// site and the automated tests build exactly the same documents.
// firestore.rules validates these shapes; keep the two in step.

export const SEASON = 2027;

export const LIMITS = { leagueName: 60, managerName: 24 };

// The competitions a league can play. Scoring is the same for every league.
export const GAMES = [
  {
    id: 'annual',
    name: 'Annual League',
    short: 'Annual',
    note: 'The whole season. Races sit in three tiers: a win is worth 30, 20 or 10 points, and the top 10 score.',
    draft: 'Draft window Jan 8 to 17, before the Tour Down Under.',
  },
  {
    id: 'giro',
    name: "Giro d'Italia",
    short: 'Giro',
    note: 'Stage results, the GC standings and the jerseys all score.',
    draft: 'Draft opens when the start list is published.',
  },
  {
    id: 'tour',
    name: 'Tour de France',
    short: 'Tour',
    note: 'Stage results, the GC standings and the jerseys all score.',
    draft: 'Draft opens when the start list is published.',
  },
  {
    id: 'vuelta',
    name: 'Vuelta a España',
    short: 'Vuelta',
    note: 'Stage results, the GC standings and the jerseys all score.',
    draft: 'Draft opens when the start list is published.',
  },
];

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

export function hasAnyGame(games) {
  return GAMES.some((g) => games && games[g.id] === true);
}

export function selectedGames(games) {
  return GAMES.filter((g) => games && games[g.id] === true);
}

// Returns a message for the first problem, or null when the input is fine.
export function validateLeagueInput({ leagueName, managerName, games }) {
  if (!cleanName(leagueName, LIMITS.leagueName)) return 'Give your league a name.';
  if (!cleanName(managerName, LIMITS.managerName)) return 'Enter the name you want to play under.';
  if (!hasAnyGame(games)) return 'Pick at least one competition.';
  return null;
}

// The league document written when a league is created.
export function buildLeague({ uid, leagueName, managerName, games, inviteCode, now }) {
  return {
    name: cleanName(leagueName, LIMITS.leagueName),
    ownerId: uid,
    memberIds: [uid],
    members: { [uid]: { name: cleanName(managerName, LIMITS.managerName), slot: 0 } },
    games: normalizeGames(games),
    season: SEASON,
    status: 'pending',
    inviteCode,
    createdAt: now,
  };
}

// The public preview shown to whoever opens the invite link.
export function buildInvite({ uid, leagueId, leagueName, managerName, games, now }) {
  return {
    leagueId,
    leagueName: cleanName(leagueName, LIMITS.leagueName),
    ownerName: cleanName(managerName, LIMITS.managerName),
    games: normalizeGames(games),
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
