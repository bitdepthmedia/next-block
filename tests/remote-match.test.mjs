import test from 'node:test';
import assert from 'node:assert/strict';
import recording from '../public/data/practice.json' with { type: 'json' };
import { RemoteReplay } from '../src/remote-match.js';
import { Timeline } from '../src/timeline.js';

test('remote replay matches the browser across batches and treats a real top-out as terminal', () => {
  const seed = 27;
  const client = new Timeline({ mode: 'remote', recording, seed });
  const server = new RemoteReplay(recording, seed);
  const opponent = new RemoteReplay(recording, seed);
  assert.equal(client.game.active.tx.txid, opponent.game.active.tx.txid);
  assert.equal(server.advance(5, [[0, 'hard'], [3, 'pause']]), null);
  assert.equal(server.tick, 0);
  assert.equal(server.game.score, 0);

  let journal = [];
  while (client.tick < 500 && client.game.phase === 'playing') {
    if (client.tick % 10 === 0 && client.input('hard')) journal.push([client.tick, 'hard']);
    client.step();
    if (client.tick % 13 === 0 || client.game.phase === 'over') {
      assert.deepEqual(server.advance(client.tick, journal), journal);
      journal = [];
    }
  }
  assert.equal(client.game.reason, 'topOut');
  assert.equal(server.game.reason, 'topOut');
  assert.equal(server.tick, client.tick);
  assert.ok(server.game.score > 0);
  assert.equal(server.game.score, client.game.score);
  assert.deepEqual(server.game.board, client.game.board);
  opponent.advance(client.tick, []);
  assert.equal(opponent.game.phase, 'playing');
  assert.equal(opponent.game.score, 0);
});
