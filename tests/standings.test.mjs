import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScores } from '../server/scores.mjs';
import { Timeline, verifyRun } from '../src/timeline.js';

const stamp = 1700000000;
const snapshot = {
  tipHash: 'b'.repeat(64),
  tipHeight: 900015,
  tipSeenAt: stamp,
  feeHistogram: [
    [1, 2000000],
    [0.1, 8000000],
  ],
  mempool: { count: 100, vsize: 10000000 },
  projectedMedian: 2,
};
const txs = Array.from({ length: 100 }, (_, i) => ({
  txid: (i + 10).toString(16).padStart(64, '0'),
  fee: 430 + i,
  vsize: 188 + i,
  rate: (430 + i) / (188 + i),
  firstSeen: stamp,
}));
const recording = {
  id: 'test-daily',
  seed: 435,
  startTime: stamp,
  durationMs: 600000,
  snapshot,
  txs,
  events: [
    {
      at: 600000,
      event: {
        type: 'block',
        height: 900016,
        hash: 'd'.repeat(64),
        txCount: 2,
        seenAt: stamp + 600,
        confirmedTxids: [txs[0].txid],
      },
    },
  ],
};
const relay = { daily: () => recording, subscribe: () => () => {} };

test('standings replay real controls, persist results, and acknowledge one ticket only once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'next-block-scores-')),
    path = join(dir, 'scores.json');
  try {
    const board = createScores(relay, path),
      entry = await board.create('daily'),
      player = new Timeline(entry);
    const journal = [
      [0, 'right'],
      [0, 'hard'],
      [2, 'rotateCW'],
      [2, 'select', 1],
      [2, 'hard'],
      [3, 'pause'],
    ];
    for (const [tick, name, arg] of journal) {
      while (player.tick < tick) player.step();
      player.input(name, arg);
    }
    player.game.finish('retired');
    const body = { ticks: player.tick, journal, end: 'retired', name: 'Ada', score: 1_000_000 };
    const receipt = board.finish(entry.id, body);
    assert.equal(receipt.entry.score, player.game.score);
    assert.equal(receipt.rank, 1);
    assert.deepEqual(board.finish(entry.id, body), receipt);
    const fresh = createScores(relay, path);
    assert.equal(fresh.list('daily', entry.day).length, 1);
    assert.equal(fresh.list('daily', entry.day)[0].name, 'Ada');
    assert.equal(fresh.list('live', entry.day).length, 0);
    const wallet = createScores(relay, join(dir, 'wallet-scores.json'), path);
    assert.equal(wallet.list('daily', entry.day)[0].id, entry.id);
    const priorRun = { ...receipt.entry, id: 'another-legacy-run', score: receipt.entry.score + 10 };
    await writeFile(path, JSON.stringify([receipt.entry, priorRun]));
    assert.equal(wallet.list('daily', entry.day)[0].id, priorRun.id);
    wallet.close();
    fresh.close();
    board.close();
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('recorded fallback and discontinuous feed events cannot enter Live standings', () => {
  const d = { mode: 'live', seed: 1, startTime: stamp, snapshot, txs };
  const params = { ticks: 1, end: 'retired', journal: [[0, 'net', 9]] };
  assert.throws(() => verifyRun(d, params, [{ type: 'source', seq: 9, mode: 'recorded' }]), /continuity/);
  assert.throws(() => verifyRun(d, params, [{ type: 'stats', seq: 10 }]), /continuity/);
});

test('ranked Daily replay reproduces the wallet through a difficulty retarget and closing payout', () => {
  const descriptor = {
    mode: 'daily',
    recording: {
      ...recording,
      txs: txs.map((tx) => ({ ...tx, vsize: 100 })),
      durationMs: 128_000,
      events: [{ at: 128_000, event: { ...recording.events[0].event, seenAt: stamp + 128 } }],
    },
  };
  const player = new Timeline(descriptor), journal = [];
  const input = (name) => {
    assert.ok(player.input(name));
    journal.push([player.tick, name]);
  };
  for (let piece = 0; piece < 42; piece++) {
    for (let tick = 0; tick < 150; tick++) player.step();
    const x = piece % 12;
    while (player.game.active.x !== x) input(player.game.active.x < x ? 'right' : 'left');
    input('hard');
  }
  assert.equal(player.game.pace.percent, 150);
  assert.equal(player.game.rows, 3);
  while (player.game.phase !== 'over') player.step();
  const payout = player.game.blocks.at(-1);
  assert.ok(payout.bankedSats > 0);
  assert.equal(payout.walletAfter, player.game.score);
  const verified = verifyRun(descriptor, { ticks: player.tick, journal, end: 'complete' });
  assert.deepEqual(verified.result, player.game.results());
});
