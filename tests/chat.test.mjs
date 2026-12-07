// Tests for the league chat helpers. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMessage, resultPosts, mergeFeed, unreadCount, MESSAGE_MAX } from '../js/chat-model.js';

test('messages are trimmed, keep at most one blank line, and are capped', () => {
  assert.equal(cleanMessage('  hi  '), 'hi');
  assert.equal(cleanMessage('a \r\n\r\n\r\n\nb'), 'a\n\nb');
  assert.equal(cleanMessage('   \n  '), '');
  assert.equal(cleanMessage(null), '');
  assert.equal(cleanMessage('x'.repeat(MESSAGE_MAX + 50)).length, MESSAGE_MAX);
});

test('a result post says who won the day and the score', () => {
  const players = [{ uid: 'a', name: 'You', slot: 0 }, { uid: 'b', name: 'Rival', slot: 1 }];
  const posts = resultPosts([
    { race: 'Paris-Nice', last: 10, winner: 'b', margin: 78, pts: { a: 146, b: 224 } },
    { race: 'GP X', last: 20, winner: null, margin: 0, pts: { a: 5, b: 5 } },
  ], players, (r) => r.toUpperCase());
  assert.deepEqual(posts.map((p) => [p.race, p.winner, p.text]), [
    ['PARIS-NICE', 'b', 'Rival wins the day by 78, 146 to 224.'],
    ['GP X', null, 'Level, 5 to 5.'],
  ]);
});

test('the feed mixes messages and results by time, results at noon on their day', () => {
  const DAY = 86400000;
  const feed = mergeFeed(
    [{ id: 'm1', at: DAY + 3600000, text: 'morning' }, { id: 'm2', at: DAY + 20 * 3600000, text: 'evening' }],
    [{ id: 'r1', kind: 'result', at: DAY, text: 'result' }]);
  assert.deepEqual(feed.map((x) => x.id), ['m1', 'r1', 'm2']);
});

test('unread counts only the other player’s newer messages', () => {
  const messages = [{ uid: 'a', at: 5 }, { uid: 'b', at: 5 }, { uid: 'b', at: 9 }];
  assert.equal(unreadCount(messages, 'a', 6), 1);
  assert.equal(unreadCount(messages, 'a', 0), 2);
  assert.equal(unreadCount(messages, 'b', 0), 1);
});
