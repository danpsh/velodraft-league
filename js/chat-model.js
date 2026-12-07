// League chat: the two players' messages, with VeloDraft's own result posts
// mixed in. Pure helpers, so they can be tested without a browser.
//
// Messages are stored in leagues/{id}/messages as { uid, text, createdAt };
// the database rules check the same limits as cleanMessage below.

export const MESSAGE_MAX = 500;

// How many of the latest messages the chat loads.
export const MESSAGE_LIMIT = 150;

// A message as it will be sent: trimmed, at most two blank lines in a row,
// and no longer than MESSAGE_MAX. Empty means there is nothing to send.
export function cleanMessage(text) {
  return String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MESSAGE_MAX)
    .trim();
}

// One post per scored race, dated the race's last scored day:
// "Paris-Nice · Friend wins the day by 78, 146 to 224."
//   results  raceResults() rows; players [{ uid, name, slot }]; labelOf(race) a display name
export function resultPosts(results, players, labelOf = (race) => race) {
  const [a, b] = players;
  return (results || []).map((r) => {
    const winner = players.find((p) => p.uid === r.winner);
    const score = `${r.pts[a.uid] || 0} to ${r.pts[b.uid] || 0}`;
    return {
      id: `result-${r.race}`,
      kind: 'result',
      at: r.last,
      race: labelOf(r.race),
      winner: winner ? winner.uid : null,
      text: winner ? `${winner.name} wins the day by ${r.margin}, ${score}.` : `Level, ${score}.`,
    };
  });
}

// Messages and result posts in one list, oldest first. A result post sits
// at noon UTC on its day, so a race's result comes after that morning's chat
// in most time zones; ties keep messages before posts.
export function mergeFeed(messages, posts) {
  const NOON = 12 * 3600000;
  const items = [
    ...(messages || []).map((m) => ({ ...m, kind: 'message', sortAt: m.at })),
    ...(posts || []).map((p) => ({ ...p, sortAt: p.at + NOON })),
  ];
  return items.sort((x, y) => x.sortAt - y.sortAt || (x.kind === 'message' ? -1 : 1));
}

// Messages from the other player that arrived after `seenAt`.
export function unreadCount(messages, uid, seenAt) {
  return (messages || []).filter((m) => m.uid !== uid && m.at > (seenAt || 0)).length;
}

// When you last looked at a league's chat, kept in this browser.
const seenKey = (leagueId, uid) => `velodraft-chat-seen-${leagueId}-${uid}`;
export function chatSeenAt(leagueId, uid) {
  try {
    return Number(localStorage.getItem(seenKey(leagueId, uid))) || 0;
  } catch (error) {
    return 0;
  }
}
export function markChatSeen(leagueId, uid, at) {
  try {
    if (at > chatSeenAt(leagueId, uid)) localStorage.setItem(seenKey(leagueId, uid), String(at));
  } catch (error) {
    // Not saved: the badge may show again on another page.
  }
}

// "Mon 9 Mar" style day headings for the chat, in the viewer's time zone.
export function chatDay(ms, now = Date.now()) {
  const d = new Date(ms);
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const today = new Date(now);
  const yesterday = new Date(now - 86400000);
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}
