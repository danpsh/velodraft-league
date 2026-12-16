// The "Nudge your friend" message in the draft room. Pure functions, tested in
// tests/dashboard.test.mjs.
//
// Kinds:
//   pick   it is the rival's turn
//   start  the draft setup has been sent and the friend has to start the draft
//   undo   you asked to undo a pick and the rival has to answer

export function nudgeMessage({ kind, rival, me, pick, total, url }) {
  if (kind === 'start') return `${rival}, I've set up our VeloDraft draft. Start it, or change the setup: ${url}`;
  if (kind === 'undo') return `${rival}, I asked to undo a pick in our VeloDraft draft. Approve or decline here: ${url}`;
  return `${rival}, you're on the clock in our VeloDraft draft. Pick ${pick} of ${total}${me ? `, ${me} is waiting` : ''}: ${url}`;
}

// A link that opens the phone's messages app with the text filled in; the
// player picks who to send it to. "sms:?&body=" works on iPhone and Android.
export function smsHref(body) {
  return `sms:?&body=${encodeURIComponent(body)}`;
}
