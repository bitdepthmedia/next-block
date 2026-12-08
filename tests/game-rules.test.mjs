import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFIG,
  Game,
  flagNames,
  shapeForTx,
  sizeForVsize,
  tierClassifier,
  subsidySats,
  speedTarget,
  feeHeat,
} from '../src/game/index.js';

const NOW = 1_770_000_000;
const hash = (n) => (n >>> 0).toString(16).padStart(8, '0') + BigInt(n).toString(16).padStart(56, '0');
const tx = (n, vsize = 100, rate = 1, extra = {}) => ({
  txid: hash(n),
  vsize,
  rate,
  fee: Math.round(vsize * rate),
  firstSeen: NOW,
  ...extra,
});
const baseline = {
  tipHeight: 900_000,
  tipHash: hash(900_000),
  tipSeenAt: NOW,
  feeHistogram: [
    [5, 1_000_000],
    [2, 2_000_000],
    [1, 5_000_000],
  ],
  mempool: { count: 28_000, vsize: 8_500_000, minFee: 0.1, relayFee: 0.1 },
  feeBaseline: 2,
  fastestFee: 2,
  projectedMedian: 5,
};
const source = Array.from({ length: 360 }, (_, i) =>
  tx(
    i + 1,
    [100, 140, 240, 401, 1_010, 2_400][i % 6],
    [0.105, 0.125, 1, 2, 5.5, 70][Math.floor(i / 3) % 6],
  ),
);
const make = (opts = {}) => {
  const g = new Game({ mode: 'daily', seed: 42, snapshot: baseline, now: NOW, txs: source, ...opts });
  g.start();
  g.drainEvents();
  return g;
};
const normal = (details, tier = 1, pieces = 1) => ({
  txid: details.txid,
  tier,
  tx: details,
  pieceId: details.txid,
  kind: 'normal',
  fee: details.fee,
  rate: details.rate,
  cellCount: pieces,
});
const block = (add = {}) => ({
  type: 'block',
  hash: hash(900_001),
  height: 900_001,
  txCount: 22,
  pool: 'Example Pool',
  seenAt: NOW + 2,
  confirmedTxids: [],
  ...add,
});
const toLastRow = (g) => {
  g.active.y = g.ghostY;
};

test('all size bands and shape choices, including mirrored five-cell pieces and high flag bits', () => {
  assert.deepEqual(
    [120, 121, 160, 161, 260, 261, 600, 601, 2000, 2001].map(sizeForVsize),
    [1, 2, 2, 3, 3, 4, 4, 5, 5, 6],
  );
  for (let i = 0; i < 30; i++)
    for (const vb of [99, 131, 171, 280, 650, 2_001]) {
      const shape = shapeForTx(tx(i, vb)).shape;
      assert.equal(shape.length, sizeForVsize(vb));
      assert.equal(new Set(shape.map(String)).size, shape.length);
    }
  assert.deepEqual(flagNames({ flags: ((1n << 34n) | (1n << 32n) | 1n).toString() }), [
    'Replace-by-fee',
    'CoinJoin',
    'Batch payout',
  ]);
  assert.deepEqual(flagNames({ flags: 'absent' }), []);
});

test('histogram uses the exact fractional rate and the strictly more expensive bytes; fallback ranks use the actual buffer', () => {
  const tier = tierClassifier(
    {
      ...baseline,
      projectedMedian: 0.18,
      feeHistogram: [
        [0.136, 1e6],
        [0.128, 2e6],
        [0.12, 5e6],
      ],
    },
    [],
  );
  assert.deepEqual(
    [0.119, 0.12, 0.1279, 0.128, 0.136, 1.8].map((r) => tier(r)),
    [0, 1, 1, 2, 3, 4],
  );
  const samples = Array.from({ length: 100 }, (_, i) => tx(i, 100, i));
  const rank = tierClassifier(
    { mempool: { vsize: 900_000 }, feeHistogram: baseline.feeHistogram },
    samples,
  );
  assert.deepEqual(
    [0, 14, 15, 44, 45, 74, 75, 99].map((r) => rank(r, hash(r))),
    [0, 0, 1, 1, 2, 2, 3, 3],
  );
  assert.equal(subsidySats(1_049_999), 312_500_000);
  assert.equal(subsidySats(1_050_000), 156_250_000);
  assert.equal(subsidySats(64 * 210000), 0);
  assert.equal(feeHeat({ feeBaseline: 0.1, fastestFee: 150 }), 2);
  assert.equal(
    speedTarget(
      { feeBaseline: 0.1, fastestFee: 150, inflowVBps: 99_999, inflowBaselineVBps: 100 },
      7_200,
    ),
    1.6,
  );
});

test('identical seeds, data, and timed controls produce the same successive pieces, score and board', () => {
  const a = make(),
    b = make();
  const seen = new Set();
  for (let i = 0; i < 44 && a.phase === 'playing'; i++) {
    const before = a.active.tx.txid;
    assert.ok(!seen.has(before));
    seen.add(before);
    assert.deepEqual(a.active, b.active);
    assert.deepEqual(a.tray, b.tray);
    a.update(123);
    b.update(33);
    b.update(40);
    b.update(50);
    for (const g of [a, b]) {
      g.action('select', i % 3);
      g.action(i % 2 ? 'rotateCCW' : 'rotateCW');
      for (let k = 0; k < i % 6; k++) g.action(i % 2 ? 'left' : 'right');
      g.action('hard');
      g.drainEvents();
    }
  }
  assert.equal(a.phase, b.phase);
  assert.deepEqual(a.results(), b.results());
  assert.deepEqual(a.board, b.board);
});

test('the tray picks the highest rate, accepts an override and one swap, then evicts an eight-pass card', () => {
  const g = make({ txs: Array.from({ length: 80 }, (_, i) => tx(i + 1, 100, (i + 1) / 10)) });
  assert.equal(g.tray[g.selected].rate, Math.max(...g.tray.map((p) => p.rate)));
  const outgoing = g.active.tx.txid,
    swapIn = g.tray[1].tx.txid;
  assert.ok(g.action('select', 1));
  assert.ok(g.action('swap'));
  assert.equal(g.active.tx.txid, swapIn);
  assert.equal(g.tray[1].tx.txid, outgoing);
  assert.equal(g.action('swap', 2), false);
  const passed = g.tray[2].tx.txid;
  for (let i = 0; i < 8; i++) {
    g.action('select', 0);
    g.action('hard');
  }
  assert.ok(g.drainEvents().some((e) => e.type === 'evict' && e.txid === passed));
  assert.ok(!g.tray.some((p) => p.tx.txid === passed));
});

test('kicks rotate at the wall, hard and soft drop score rows, and ten lock resets are the limit', () => {
  const g = make({ txs: Array.from({ length: 32 }, (_, i) => tx(i + 1, 141)) });
  assert.ok(g.action('rotateCW'));
  while (g.action('right')) {
    /* Reach the wall. */
  }
  assert.equal(g.active.x, 11);
  assert.ok(g.action('rotateCCW'));
  assert.equal(g.active.x, 10);
  const startY = g.active.y;
  g.action('soft');
  assert.equal(g.score, 1);
  assert.equal(g.active.y, startY + 1);
  const to = g.ghostY,
    y = g.active.y;
  g.action('hard');
  assert.equal(g.score, 1 + 2 * (to - y));
  const id = g.active.tx.txid;
  toLastRow(g);
  for (let i = 0; i < 10; i++) {
    g.update(490);
    assert.ok(g.action(i % 2 ? 'right' : 'left'));
  }
  g.update(490);
  g.action('left');
  g.update(10);
  assert.notEqual(g.active.tx.txid, id);
});

test('simultaneous rows, combo, level and full template score once and accrue pending fees', () => {
  const g = make({ txs: Array.from({ length: 160 }, (_, i) => tx(i + 1, 100, 5)) });
  // Nine prior rows, then fill the last column of two rows with a vertical domino.
  g.rows = 9;
  g.templateRows = 19;
  const filler = tx(2_000, 110, 1);
  for (const y of [18, 19]) for (let x = 0; x < 11; x++) g.board[y][x] = normal(filler, 1, 2);
  g.active = {
    ...g.active,
    tx: tx(2_001, 140, 2),
    tier: 2,
    size: 2,
    shape: [
      [0, 0],
      [0, 1],
    ],
    x: 11,
    y: 18,
  };
  g.action('hard');
  assert.equal(g.rows, 11);
  assert.equal(g.level, 2);
  assert.equal(g.combo, 1);
  assert.equal(g.score, (22 * 20 + 2 * 40) * 1.5 + 10_000);
  assert.equal(g.fees, 11 * 110 + 280);
  assert.equal(g.pendingSats, g.fees);
  assert.equal(g.bankedSats, 0);
  assert.equal(g.templateRows, 20);
  for (let x = 0; x < 11; x++) g.board[19][x] = normal(tx(3_000 + x, 100, 2), 2);
  g.active = { ...g.active, tier: 2, x: 11, y: 19, shape: [[0, 0]] };
  const before = g.score;
  g.action('hard');
  assert.equal(g.score - before, Math.round(12 * 40 * 1.1 * 1.1));
  assert.equal(g.bestCombo, 2);
  assert.equal(g.drainEvents().filter((e) => e.type === 'fullTemplate').length, 1);
});

test('real blocks remove exact cells once, collect the correct rewards, compact columns, and freeze gravity for 1.2 seconds', () => {
  const g = make();
  const mined = tx(10_000, 200, 2),
    waiting = tx(10_001, 200, 90);
  g.board[8][2] = normal(mined, 2, 2);
  g.board[19][4] = normal(mined, 2, 2);
  g.board[7][7] = normal(waiting, 4, 2);
  g.board[19][7] = { kind: 'backlog', pieceId: 'b', tier: 0 };
  g.templateRows = 10;
  g.intervalPoints = 100;
  g.score = 100;
  const ev = block({ confirmedTxids: [mined.txid] });
  g.feed(ev);
  g.feed(ev);
  const result = g.blocks[0];
  assert.equal(g.blocks.length, 1);
  assert.equal(result.confirmedCells, 2);
  assert.equal(g.confirmed, 1);
  assert.equal(result.sweepPoints, 160);
  assert.equal(result.blockReward, Math.round(3125 * 0.5 + 0.25 * 260 * 0.5));
  assert.equal(result.bankedSats, 400);
  assert.equal(result.walletBefore, 100);
  assert.equal(result.payoutPoints, 160 + 400 + result.blockReward);
  assert.equal(result.walletAfter, g.score);
  assert.equal(g.score, 100 + result.payoutPoints);
  assert.equal(g.pendingSats, 0);
  assert.equal(g.fees, 400);
  assert.equal(g.templateRows, 0);
  assert.equal(g.board[19][7].txid, waiting.txid);
  assert.equal(g.board.flat().filter(Boolean).length, 1);
  const y = g.active.y;
  g.update(1_190);
  assert.equal(g.active.y, y);
  assert.ok(g.action('left'));
  g.update(10);
  assert.equal(g.freezeMs, 0);
  assert.equal(g.active.y, y);
});

test('pending shares pay once across blocks, including a block queued during pause', () => {
  const g = make();
  const split = tx(45_000, 140, 1, { fee: 101 });
  const free = tx(45_001, 100, 0);
  g.board[19][0] = normal(split, 1, 2);
  g.board[18][1] = normal(split, 1, 2);
  for (let x = 1; x < 11; x++) g.board[19][x] = normal(free, 0);
  g.active = { ...g.active, tx: free, tier: 0, x: 11, y: 19, shape: [[0, 0]] };
  g.action('hard');
  const opening = g.score;
  assert.deepEqual([g.results().bankedSats, g.results().pendingSats], [0, 51]);

  g.action('pause');
  const first = block({ txCount: 1 });
  g.feed(first);
  assert.equal(g.score, opening);
  g.action('pause');
  g.feed(first);
  const receipt = g.blocks[0];
  assert.equal(g.blocks.length, 1);
  assert.equal(receipt.bankedSats, 51);
  assert.equal(receipt.payoutPoints, 51 + receipt.subsidyBonus + receipt.feeBonus);
  assert.equal(g.score, opening + receipt.payoutPoints);

  g.feed(block({ hash: hash(900_002), height: 900_002, confirmedTxids: [split.txid] }));
  const second = g.blocks[1];
  assert.equal(second.walletBefore, receipt.walletAfter);
  assert.equal(second.bankedSats, 50);
  assert.equal(second.payoutPoints, 50 + second.sweepPoints);
  g.feed(block({ hash: hash(900_003), height: 900_003 }));
  assert.equal(g.blocks[2].payoutPoints, 0);
  assert.equal(g.score, second.walletAfter);
  assert.deepEqual([g.results().fees, g.results().bankedSats, g.results().pendingSats], [101, 101, 0]);
});

test('the 2,016-block game epoch counts active time and retargets difficulty on the next placement', () => {
  const g = make({ mode: 'live', txs: Array.from({ length: 200 }, (_, i) => tx(i + 1)) });
  const drop = () => {
    const x = g.placedPieces % CONFIG.columns;
    while (g.active.x !== x) assert.ok(g.action(g.active.x < x ? 'right' : 'left'));
    assert.ok(g.action('hard'));
  };
  const playWindow = (pieces, ms) => {
    for (let i = 0; i < pieces; i++) {
      g.update(ms);
      drop();
    }
    return g.drainEvents().filter((e) => e.type === 'paceRetarget');
  };
  g.action('pause');
  g.update(CONFIG.paceWindowMs);
  g.action('pause');
  g.feed(block());
  g.update(CONFIG.blockFreezeMs);
  assert.equal(g.pace.elapsedMs, 0);
  assert.equal(g.gameBlocksToRetarget, 2_016);
  assert.ok(g.action('swap', 1));
  assert.equal(g.pace.pieces, 0);

  assert.deepEqual(playWindow(20, 3_000), []);
  assert.equal(g.gameBlocksToRetarget, 1_008);
  assert.deepEqual(playWindow(19, 3_000), []);
  g.update(2_990);
  assert.equal(g.gameBlocksToRetarget, 1);
  g.update(10);
  assert.equal(g.gameBlocksToRetarget, 0);
  assert.equal(g.pace.percent, 100);
  const originalFall = g.fallInterval;
  drop();
  assert.deepEqual(g.pace, { percent: 150, elapsedMs: 0, pieces: 0, lastAverageMs: 3_000 });
  assert.equal(g.gameBlocksToRetarget, 2_016);
  assert.ok(Math.abs(g.fallInterval - originalFall / 1.50) < 0.001);
  assert.equal(g.drainEvents().filter((e) => e.type === 'paceRetarget').length, 1);

  const [steady] = playWindow(24, 5_000);
  assert.equal(steady.title, 'Difficulty steady');
  assert.equal(steady.percent, 150);
  const [slower] = playWindow(15, 8_000);
  assert.equal(slower.averageMs, 8_000);
  assert.equal(slower.percent, 135);
  g.feed({ type: 'difficultyAdjusted', height: 901_152, changePct: 15 });
  assert.equal(g.pace.percent, 135);
  assert.equal(g.difficultyFactor, 1.1);
});

test('pace ignores an empty feed and respects its bounds and tolerance on automatic locks', () => {
  const waiting = make({ txs: [] });
  waiting.update(150_000);
  assert.equal(waiting.pace.elapsedMs, 0);
  for (const [previous, pieces, ms, expected] of [
    [100, 30, 120_000, 125],
    [150, 40, 120_000, 200],
    [225, 60, 120_000, 250],
    [80, 15, 120_000, 75],
    [110, 27, 121_500, 110],
    [110, 22, 121_000, 110],
  ]) {
    const g = make();
    Object.assign(g.pace, { percent: previous, pieces: pieces - 1, elapsedMs: ms - CONFIG.lockDelay });
    toLastRow(g);
    g.update(CONFIG.lockDelay);
    assert.equal(g.pace.percent, expected);
    assert.equal(g.pace.lastAverageMs, ms / pieces);
  }
});

test('a sweep can complete rows by column gravity; an empty block pays its subsidy and clears the backlog without matching payments', () => {
  const g = make();
  for (let x = 0; x < 12; x++) g.board[7 + (x % 4)][x] = normal(tx(11_000 + x), 0);
  g.board[19][2] = { kind: 'backlog', pieceId: 'b', tier: 0 };
  g.feed(block({ txCount: 1, confirmedTxids: [g.board[7][0].txid] }));
  assert.equal(g.rows, 1);
  assert.equal(g.confirmed, 0);
  assert.equal(g.blocks[0].fill, 0.05);
  assert.ok(g.blocks[0].blockReward > 0);
  assert.equal(g.blocks[0].bankedSats, 1200);
  assert.equal(g.blocks[0].rowPoints, 120);
  assert.equal(g.blocks[0].payoutPoints, 1200 + 120 + g.blocks[0].blockReward);
  assert.equal(g.board.flat().filter(Boolean).length, 0);
  assert.ok(g.collection.has('Empty block'));
});

test('unknown confirmation lists are never guessed; explicitly estimated settlements stay out of the exact transaction count', () => {
  const g = make();
  const a = tx(20_001, 200, 10);
  g.board[19][0] = normal(a, 3);
  g.feed(block({ confirmedTxids: undefined, p10Rate: 1 }));
  assert.ok(g.board[19][0]);
  g.feed(
    block({
      hash: hash(900_002),
      height: 900_002,
      confirmedTxids: undefined,
      p10Rate: 1,
      estimated: true,
    }),
  );
  assert.equal(g.board[19][0], null);
  assert.equal(g.blocks.at(-1).estimated, true);
  assert.equal(g.confirmed, 0);
});

test('real events queue during a pause, remain ordered on resume, and live chronology survives the pause', () => {
  const g = make({ mode: 'live' });
  g.action('pause');
  const y = g.active.y;
  g.update(2_000);
  g.feed(block({ height: 900_001, seenAt: NOW + 2 }));
  g.update(3_000);
  g.feed(block({ height: 900_002, hash: hash(900_002), seenAt: NOW + 5 }));
  assert.equal(g.now, NOW + 5);
  assert.equal(g.active.y, y);
  assert.equal(g.blocks.length, 0);
  g.action('pause');
  assert.deepEqual(
    g.blocks.map((b) => b.height),
    [900_001, 900_002],
  );
  assert.equal(g.now, NOW + 5);
  assert.equal(g.blockAge, 0);
  const daily = make();
  daily.action('pause');
  daily.update(30_000);
  assert.equal(daily.now, NOW);
});

test('slow blocks, backlog, fee spikes, purge, fee bumps, epoch changes and a halving all react to normalized feed events', () => {
  const g = make({ mode: 'practice' });
  g.feed({ type: 'stats', tipSeenAt: NOW - 2_700, fastestFee: 8, feeBaseline: 1 });
  assert.ok(g.board.flat().some((c) => c?.kind === 'backlog'));
  assert.ok(g.collection.has('Slow block'));
  assert.ok(g.heat >= 1.5);
  g.tray[2].tier = 0;
  const oldCheap = g.tray[2].tx.txid;
  g.feed({ type: 'stats', mempool: { minFee: 1, relayFee: 0.1 } });
  assert.ok(g.purging);
  assert.ok(!g.tray.some((c) => c?.tier === 0 || c?.tx.txid === oldCheap));
  const old = g.tray[0].tx.txid,
    newTx = tx(12_001, 141, 90);
  g.feed({ type: 'replaced', oldTxid: old, newTx });
  assert.equal(g.tray[0].tx.txid, newTx.txid);
  const falling = g.active.tx;
  g.action('hard');
  const score = g.score;
  g.feed({ type: 'replaced', oldTxid: falling.txid, newTx: tx(12_002, 400, 50) });
  assert.ok(!g.board.flat().some((c) => c?.txid === falling.txid));
  assert.equal(g.score, score);
  g.feed({ type: 'difficultyAdjusted', height: 901_152, changePct: -23 });
  assert.equal(g.difficultyFactor, 0.9);
  g.feed(block({ height: 1_050_000 }));
  assert.ok(g.collection.has('Halving'));
  assert.ok(!g.board.flat().some((c) => c?.kind === 'backlog'));
  const events = g.drainEvents().map((e) => e.type);
  for (const e of ['slowBlock', 'backlog', 'feeSpike', 'purge', 'feeBump', 'difficulty', 'halving'])
    assert.ok(events.includes(e), e);
});

test('the tray only couples a real parent relationship and locks the child in as the next piece', () => {
  const g = make();
  const parent = tx(45_001, 140, 0.5),
    child = tx(45_002, 180, 12);
  g.feed({ type: 'linkedPair', parentTx: parent, childTx: child, slot: 1 });
  assert.ok(!g.tray[1].linked);
  child.parentTxids = [parent.txid];
  g.feed({ type: 'linkedPair', parentTx: parent, childTx: child, slot: 1 });
  const card = g.tray[1];
  assert.equal(card.tx.txid, parent.txid);
  assert.equal(card.linked.tx.txid, child.txid);
  assert.equal(card.rate, (parent.fee + child.fee) / 320);
  g.action('select', 1);
  g.action('hard');
  assert.equal(g.active.tx.txid, parent.txid);
  g.action('select', 2);
  g.action('hard');
  assert.equal(g.active.tx.txid, child.txid);
  assert.equal(g.action('swap', 0), false);
});

test('Live top-out ends the run, Practice recovers a playable board, and a recorded interval disables Live standings', () => {
  for (const mode of ['practice', 'live', 'daily']) {
    const g = make({ mode, txs: Array.from({ length: 80 }, (_, i) => tx(i + 1)) });
    while (g.placedPieces < 42 && g.phase === 'playing') g.action('hard');
    assert.equal(g.phase, mode === 'practice' ? 'playing' : 'over');
  }
  const g = make({ mode: 'live' });
  g.feed({ type: 'source', mode: 'recorded', provider: 'Local archive' });
  assert.equal(g.leaderboardEligible, false);
  assert.equal(g.effectiveMode, 'practice');
});

test('sparse feeds recover using old unused buffer entries and fresh transactions, age expired records, and never reissue a transaction', () => {
  const g = make({ mode: 'live', txs: [tx(1, 100, 1, { firstSeen: NOW - 1300 }), tx(2)] });
  assert.equal(g.active.tx.txid, hash(2));
  assert.ok(g.tray.every((p) => p === null));
  g.action('hard');
  assert.equal(g.active, null);
  g.feed({ type: 'txs', txs: [tx(2), tx(3), tx(4)] });
  assert.equal(new Set([g.active, ...g.tray].filter(Boolean).map((c) => c.tx.txid)).size, 2);
  assert.ok(g.pool.recent.size <= CONFIG.bufferSize);
  assert.ok(g.tray.every((c) => !c || c.tx.txid !== hash(2)));
});

test('a provider snapshot replaces unavailable market inputs while locked tiers survive the switch', () => {
  const g = make({
    snapshot: {
      ...baseline,
      fastestFee: 30,
      difficulty: { previousChangePct: 22 },
      mempool: { ...baseline.mempool, minFee: 0.7 },
    },
  });
  const cards = g.tray.map((p) => [p.tx.txid, p.tier]);
  assert.ok(g.purging);
  assert.equal(g.heat, 2);
  assert.equal(g.difficultyFactor, 1.1);
  g.feed({
    type: 'snapshot',
    tipHeight: baseline.tipHeight,
    tipSeenAt: NOW,
    mempool: { count: 900, vsize: 800000 },
  });
  assert.equal(g.purging, false);
  assert.equal(g.heat, 1);
  assert.equal(g.emptyMarket, true);
  assert.deepEqual(
    g.tray.map((p) => [p.tx.txid, p.tier]),
    cards,
  );
});

test('a low-tier falling piece can be swapped during a purge without returning a purged card to the tray', () => {
  const g = make();
  g.active.tier = 0;
  const outgoing = g.active.tx.txid;
  g.feed({ type: 'stats', mempool: { minFee: 1, relayFee: 0.1 } });
  assert.ok(g.action('swap', 0));
  assert.ok(g.tray.every((card) => card && card.tier !== 0 && card.tx.txid !== outgoing));
});

test('an attested package remains eligible when a provider reports the same effective rate for both members', () => {
  const parent = tx(60_001, 100, 0.1),
    child = tx(60_002, 200, 12, { parentTxids: [parent.txid] });
  const combined = (parent.fee + child.fee) / (parent.vsize + child.vsize);
  parent.rate = child.rate = combined;
  const g = make({ txs: [child, parent] });
  assert.equal(g.active.tx.txid, parent.txid);
  assert.equal(g.active.linked.tx.txid, child.txid);
  assert.equal(g.active.rate, combined);
  assert.equal(g.pool.used.size, 2);
});

test('Daily deals identical transaction IDs, shapes and priced tiers at different drop paces despite market arrivals', () => {
  const tape = {
    startTime: NOW,
    durationMs: 600_000,
    snapshot: baseline,
    txs: source.slice(0, 180),
    events: [
      { at: 900, event: { type: 'txs', txs: source.slice(180) } },
      { at: 1_300, event: { type: 'stats', projectedMedian: 0.2, feeHistogram: [[0.2, 9e6]] } },
      { at: 600_000, event: block({ seenAt: NOW + 600 }) },
    ],
  };
  function play(pace) {
    const g = make({ txs: tape.txs, dailyTape: tape });
    const dealt = [];
    let t = 0,
      next = 0;
    for (let i = 0; i < 16; i++) {
      const end = t + pace;
      while (tape.events[next]?.at <= end) {
        const entry = tape.events[next++];
        g.update(entry.at - t);
        t = entry.at;
        g.feed(entry.event);
      }
      g.update(end - t);
      t = end;
      dealt.push([g.active, ...g.tray].map((p) => [p.dealIndex, p.tx.txid, p.tier, p.name, p.pricedAt]));
      for (let j = 0; j < i % 6; j++) g.action(i % 2 ? 'left' : 'right');
      g.action('select', 0);
      g.action('hard');
    }
    return dealt;
  }
  assert.deepEqual(play(175), play(850));
});

test('the Daily dealer waits for the tape to reveal a transaction and honors the closing block’s exact confirmation', () => {
  const initial = tx(70_001),
    future = tx(70_002, 141, 0.24);
  const arrival = { type: 'txs', txs: [future] };
  const closing = block({ seenAt: NOW + 600, confirmedTxids: [future.txid] });
  const tape = {
    startTime: NOW,
    durationMs: 600_000,
    snapshot: baseline,
    txs: [initial],
    events: [
      { at: 2_000, event: arrival },
      { at: 600_000, event: closing },
    ],
  };
  const g = make({ txs: tape.txs, dailyTape: tape });
  assert.equal(g.active.tx.txid, initial.txid);
  assert.ok(g.tray.every((p) => p === null));
  g.action('hard');
  g.update(2_000);
  assert.equal(g.active, null);
  g.feed(arrival);
  assert.equal(g.active.tx.txid, future.txid);
  g.action('hard');
  g.feed(closing);
  assert.equal(g.blocks[0].confirmedCells, 2);
  assert.equal(g.confirmed, 1);
});

test('during a feed gap the sampler recovers the oldest fresh unused transactions displaced from its 500-entry sample', () => {
  const batch = Array.from({ length: 506 }, (_, i) => tx(80_000 + i));
  const g = make({ mode: 'practice', txs: batch });
  assert.equal(g.pool.recent.size, 500);
  const ids = new Set([g.active.tx.txid]);
  const recovered = [];
  for (let i = 0; i < 505; i++) {
    // Cycle the selected slot to avoid age-based discards in this supply check.
    g.action('select', i % 3);
    g.action('hard');
    if (!g.active) break;
    assert.ok(!ids.has(g.active.tx.txid));
    ids.add(g.active.tx.txid);
    if (batch.slice(0, 6).some((tx) => tx.txid === g.active.tx.txid)) recovered.push(g.active.tx.txid);
  }
  assert.ok(recovered.length >= 4);
  assert.equal(recovered[0], batch[0].txid);
});
