// One line for each league on the home page: what needs doing, or how the
// league stands. No Firebase imports, so the tests can check it directly.
import { describeDraft } from './draft-model.js';
import { openWindow, swapsUsed, SWAPS_PER_WINDOW } from './transfer-model.js';
import { gtCalendar, draftWindowState, racePhase, openRestDay, GT_GAMES } from './gt-model.js';
import { annualDraftOpen } from './season-model.js';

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
  const nameOf = (id) => (id === uid ? 'You' : ((league.members && league.members[id] && league.members[id].name) || 'Your friend'));
  const other = league.memberIds.find((id) => id !== uid);

  // After the lock, a league without a finished draft sits the Annual out.
  if ((!draft || draft.status !== 'done') && !annualDraftOpen(now)) return null;
  if (!draft) return { tone: 'mine', target: 'draft', text: 'Annual draft: choose who picks first' };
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

// The Grand Tour line for a league's home card, for the Grand Tour whose
// draft or race is on at `now` (they never overlap), or null.
//   game: 'giro' | 'tour' | 'vuelta'; draft and transfers are its documents
// Returns { tone, text, target, game } with target 'gt-draft', 'gt-swaps' or 'gt'.
export function gtGlance({ league, uid, game, draft, transfers = null, now = Date.now() }) {
  if (!league || (league.memberIds || []).length < 2 || !league.games || !league.games[game]) return null;
  const cal = gtCalendar(game);
  const name = cal.short;
  const nameOf = (id) => (id === uid ? 'You' : ((league.members && league.members[id] && league.members[id].name) || 'Your friend'));
  const other = league.memberIds.find((id) => id !== uid);
  const line = (tone, target, text) => ({ tone, target, text, game });
  const win = draftWindowState(game, now);
  if (win === 'open') {
    const closes = `closes ${day(cal.draftCloses)}`;
    if (!draft) return line('mine', 'gt-draft', `${name} draft open (${closes}): choose who picks first`);
    const v = describeDraft(draft, league, uid);
    if (v.status === 'lobby') {
      return v.canStart
        ? line('mine', 'gt-draft', `${name} draft: your turn to start it (${closes})`)
        : line('wait', 'gt-draft', `${name} draft: waiting for ${nameOf(other)} to start (${closes})`);
    }
    if (v.status === 'live') {
      if (v.undo && !v.undo.mine) return line('mine', 'gt-draft', `${name} draft: ${nameOf(v.undo.by)} asked to undo a pick`);
      return v.myTurn
        ? line('mine', 'gt-draft', `${name} draft: your pick (${v.made + 1} of ${v.total}, ${closes})`)
        : line('wait', 'gt-draft', `${name} draft: ${nameOf(v.onClock)}'s pick (${v.made + 1} of ${v.total})`);
    }
    return line('info', 'gt', `${name} draft done. Stage 1 ${day(cal.draftCloses)}`);
  }
  if (racePhase(game, now) !== 'on' || !draft || draft.status !== 'done') return null;
  const injury = transfers && transfers.injury;
  if (injury && injury.by !== uid) return line('mine', 'gt-swaps', `${name}: ${nameOf(injury.by)} asked for an injury swap`);
  const rest = openRestDay(game, now);
  if (rest) return line('mine', 'gt-swaps', `${name} rest day ${rest.number}: swaps open until ${day(rest.closes)}`);
  if (injury) return line('wait', 'gt-swaps', `${name}: your injury swap is waiting for ${nameOf(other)}`);
  return line('info', 'gt', `The ${name} is on`);
}

// The Grand Tour whose draft window or race is on at `now`, or null.
export function currentGrandTour(now = Date.now()) {
  return GT_GAMES.find((g) => draftWindowState(g, now) === 'open' || racePhase(g, now) === 'on') || null;
}
