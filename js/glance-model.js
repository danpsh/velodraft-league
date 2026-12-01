// One line for each league on the home page: what needs doing, or how the
// league stands. No Firebase imports, so the tests can check it directly.
import { describeDraft } from './draft-model.js';
import { openWindow, swapsUsed, SWAPS_PER_WINDOW } from './transfer-model.js';

const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Returns { tone, text, target } or null when there is nothing to add (the
// opponent has not joined, or the league does not play the Annual League).
//   tone:   'mine' (your move), 'wait' (your opponent's move) or 'info'
//   target: 'draft', 'transfers' or 'dashboard', the page the line links to
// `score` is { totals, leader, lead, races } from computeAnnual, plus
// `firstRace` ("Santos Tour Down Under, Jan 19"), all optional.
export function leagueGlance({ league, uid, draft, transfers = null, score = null, now = Date.now() }) {
  if (!league || (league.memberIds || []).length < 2) return null;
  if (!league.games || !league.games.annual) return null;
  const nameOf = (id) => (id === uid ? 'You' : ((league.members && league.members[id] && league.members[id].name) || 'Your opponent'));
  const other = league.memberIds.find((id) => id !== uid);

  if (!draft) return { tone: 'mine', target: 'draft', text: 'Annual draft: flip a coin for first pick' };
  const v = describeDraft(draft, league, uid);
  if (v.status === 'lobby') {
    const first = v.firstUid === uid ? 'you pick' : `${nameOf(v.firstUid)} picks`;
    return v.canStart
      ? { tone: 'mine', target: 'draft', text: `Annual draft: ${first} first. Your turn to start it` }
      : { tone: 'wait', target: 'draft', text: `Annual draft: ${first} first. Waiting for ${nameOf(other)} to start` };
  }
  if (v.status === 'live') {
    const pick = `pick ${v.made + 1} of ${v.total}`;
    if (v.undo && !v.undo.mine) return { tone: 'mine', target: 'draft', text: `Annual draft: ${nameOf(v.undo.by)} asked to undo a pick` };
    if (v.undo) return { tone: 'wait', target: 'draft', text: `Annual draft: waiting for ${nameOf(other)} to answer your undo request` };
    return v.myTurn
      ? { tone: 'mine', target: 'draft', text: `Annual draft: your pick (${pick})` }
      : { tone: 'wait', target: 'draft', text: `Annual draft: ${nameOf(v.onClock)}'s pick (${pick})` };
  }
  if (v.status !== 'done') return null;

  const window = openWindow(now);
  if (window) {
    const left = Math.max(0, SWAPS_PER_WINDOW - swapsUsed(transfers, uid, window.id));
    return {
      tone: left ? 'mine' : 'info',
      target: 'transfers',
      text: `Transfer window open until ${day(window.closes)}: ${left} of ${SWAPS_PER_WINDOW} swaps left`,
    };
  }
  if (score && score.races) {
    const mine = (score.totals && score.totals[uid]) || 0;
    const theirs = (score.totals && score.totals[other]) || 0;
    const line = `${Math.max(mine, theirs)}–${Math.min(mine, theirs)}`;
    if (!score.leader) return { tone: 'info', target: 'dashboard', text: `Level at ${mine} points` };
    return score.leader === uid
      ? { tone: 'info', target: 'dashboard', text: `You lead by ${score.lead} (${line})` }
      : { tone: 'info', target: 'dashboard', text: `${nameOf(score.leader)} leads by ${score.lead} (${line})` };
  }
  return {
    tone: 'info',
    target: 'dashboard',
    text: score && score.firstRace ? `Rosters set. First points: ${score.firstRace}` : 'Rosters set',
  };
}
