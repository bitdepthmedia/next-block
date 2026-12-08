import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay } from '../server/feed.mjs';
import { createArchive, FeedRecorder, SLICE_MS } from '../server/feed-archive.mjs';
import {
  addToBuffer,
  normalizeTx,
  normalizeBlockchainTx,
  verifiedPair,
  knownReplacements,
  messageTxs,
  blockchainMembership,
} from '../server/providers/normalize.mjs';

const txid = (n) => n.toString(16).padStart(64, '0');
const tx = (n, time = Date.now() / 1000) => ({
  txid: txid(n),
  fee: 10,
  vsize: 100,
  rate: 0.1,
  firstSeen: time,
});
const fakeBlock = (height, time = Date.now() / 1000) => ({
  height,
  hash: txid(10000 + height),
  seenAt: time,
  timestamp: time,
  txCount: 2,
  pool: 'Example pool',
});
const snapshot = (time) => ({
  type: 'snapshot',
  tipHeight: 100,
  tipHash: txid(10100),
  tipSeenAt: time,
  feeHistogram: [[1.2, 123]],
  mempool: { count: 1, vsize: 123 },
});
const sample = {
  id: 'mainnet-sample',
  source: 'recorded test fixture',
  seed: 10,
  startTime: 1000,
  durationMs: SLICE_MS,
  snapshot: snapshot(1000),
  txs: [tx(1, 1000)],
  events: [],
};
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
async function until(fn, message) {
  const end = Date.now() + 1800;
  while (!fn() && Date.now() < end) await wait(4);
  assert.ok(fn(), message);
}

function stub(name, h = 100) {
  const api = {
    name,
    socket: true,
    capabilities: { hasExactConfirm: true },
    available: true,
    watched: 0,
    attempts: 0,
    h,
    requestedBlocks: [],
    async initial() {
      api.attempts++;
      if (!api.available) throw Error('Offline');
      return {
        tip: fakeBlock(api.h),
        stats: { feeHistogram: [[0.1, 33000]], mempool: { count: 10, vsize: 2000 } },
        txs: [tx(1), tx(2)],
      };
    },
    async height() {
      if (!api.available) throw Error('Offline');
      return api.h;
    },
    async blockAt(height) {
      return fakeBlock(height);
    },
    async txids(hash) {
      api.requestedBlocks.push(hash);
      return [txid(1), txid(999)];
    },
    watch(ctx) {
      api.ctx = ctx;
      api.watched++;
      ctx.beat();
    },
  };
  return api;
}

test('fractional fee, 64-bit flags, provenance and capacity survive normalization', () => {
  const tuple = [txid(1), 21, 140.25, 0, 0.1497, 1099511640070, 1980];
  assert.equal(normalizeTx(tuple, 2000).flags, '1099511640070');
  assert.equal(normalizeTx(tuple, 2000).rate, 0.1497);
  assert.equal(normalizeTx({ txid: 'broken', fee: 7, vsize: 1 }, 2000), null);
  const normalized = normalizeBlockchainTx(
    { hash: txid(2), size: 253, inputs: [{ prev_out: { value: 110 } }], out: [{ value: 100 }] },
    2000,
  );
  assert.equal(normalized.fee, 10);
  assert.equal(normalized.estimatedVsize, true);
  const map = new Map();
  addToBuffer(
    map,
    Array.from({ length: 520 }, (_, i) => tx(i, 2000)),
    2000,
  );
  assert.equal(map.size, 500);
  assert.ok(!map.has(txid(19)));
  addToBuffer(map, [], 3201);
  assert.equal(map.size, 0);
  const message = {
    transactions: [{ txid: txid(1), fee: 21, vsize: 140.25 }],
    'projected-block-transactions': { blockTransactions: [tuple] },
  };
  assert.equal(messageTxs(message, 2000, true)[0].flags, '1099511640070');
});

test('RBF uses the replacement tree and CPFP uses an actual direct input relationship', () => {
  const parent = tx(1, 1000),
    child = { ...tx(2, 1000), fee: 222 };
  const result = knownReplacements(
    [{ tx: child, replaces: [{ tx: parent, replaces: [] }] }],
    new Set([parent.txid]),
    1000,
  );
  assert.deepEqual(
    result.map((r) => [r.oldTxid, r.newTx.txid]),
    [[parent.txid, child.txid]],
  );
  const pair = verifiedPair(
    {
      cluster: {
        txs: [
          { ...parent, weight: 400, parents: [] },
          { ...child, weight: 400, parents: [0] },
        ],
      },
    },
    child.txid,
    1000,
    () => ({ rate: 5 }),
  );
  assert.deepEqual(pair[1].parentTxids, [parent.txid]);
  assert.deepEqual(
    verifiedPair({ ancestors: [parent] }, child.txid, 1000, () => null),
    [],
  );
});

test('single upstream serves all clients, orders events, resumes by sequence and intersects exact txids', async (t) => {
  const a = stub('primary');
  const relay = createRelay({ providers: [a], recording: sample, archiveDir: null });
  t.after(() => relay.stop());
  let events = [];
  relay.subscribe((e) => events.push(e));
  relay.start();
  relay.start();
  await until(() => a.watched === 1);
  const initial = relay.snapshot();
  const stop = relay.subscribe(() => {});
  assert.equal(a.watched, 1);
  a.ctx.txs([tx(88)]);
  a.ctx.stats({ fastestFee: 0.128 });
  a.h++;
  a.ctx.tip(fakeBlock(101));
  a.ctx.tip(fakeBlock(101));
  await until(() => events.some((e) => e.type === 'block'));
  assert.deepEqual(events.find((e) => e.type === 'block').confirmedTxids, [txid(1)]);
  assert.equal(a.requestedBlocks.length, 1);
  assert.equal(relay.snapshot().snapshot.tipHeight, 101);
  assert.ok(!relay.snapshot().txs.some((item) => item.txid === txid(1)));
  a.ctx.txs([tx(1), tx(999)]); // A delayed response from /mempool/recent.
  assert.ok(!relay.snapshot().txs.some((item) => item.txid === txid(1) || item.txid === txid(999)));
  const resumed = [];
  relay.subscribe((event) => resumed.push(event), initial.sequence);
  assert.deepEqual(
    resumed.map((e) => e.seq),
    events.filter((e) => e.seq > initial.sequence).map((e) => e.seq),
  );
  assert.deepEqual(
    events.map((e) => e.seq),
    events.map((_, i) => i + 1),
  );
  stop();
});

test('on reconnect at most three missed blocks are delivered, in height order', async (t) => {
  const a = stub('primary'),
    b = stub('backup', 105);
  const relay = createRelay({
    providers: [a, b],
    recording: sample,
    archiveDir: null,
    timing: { crossCheckMs: Infinity, healthProbeMs: Infinity },
  });
  const blocks = [];
  relay.subscribe((e) => {
    if (e.type === 'block') blocks.push(e);
  });
  t.after(() => relay.stop());
  relay.start();
  await until(() => a.ctx);
  a.available = false;
  a.ctx.fail(Error('socket closed'), true);
  await until(() => b.ctx);
  assert.deepEqual(
    blocks.map((e) => e.height),
    [103, 104, 105],
  );
  assert.deepEqual(
    blocks.map((e) => e.confirmedTxids),
    [[txid(1)], [], []],
  );
});

test('fails over in provider order, enters recorded mode after the outage and resumes a healthy feed', async (t) => {
  const a = stub('primary'),
    b = stub('community'),
    c = stub('blockstream.info'),
    d = stub('blockchain.info');
  const all = [a, b, c, d];
  const relay = createRelay({
    providers: all,
    recording: sample,
    archiveDir: null,
    random: () => 0.5,
    timing: {
      heartbeatMs: 3,
      offlineMs: 45,
      staleMs: 10000,
      retryBaseMs: 25,
      healthProbeMs: 15,
      recoveryMs: 60,
      crossCheckMs: Infinity,
    },
  });
  const seen = [];
  relay.subscribe((e) => {
    if (e.type === 'source' && !e.stale) seen.push(e);
  });
  t.after(() => relay.stop());
  relay.start();
  for (const p of all) {
    await until(() => p.ctx, 'connected to ' + p.name);
    p.available = false;
    p.ctx.fail(Error('Offline'), true);
  }
  await until(() => relay.snapshot().source.mode === 'recorded');
  assert.deepEqual(
    seen.map((e) => e.provider),
    [...all.map((p) => p.name), sample.source],
  );
  assert.equal(relay.snapshot().snapshot.tipHeight, sample.snapshot.tipHeight);
  b.available = true;
  await until(() => relay.snapshot().source.provider === b.name);
  a.available = true;
  await wait(24);
  assert.equal(relay.snapshot().source.provider, b.name);
  await until(() => relay.snapshot().source.provider === a.name);
  assert.equal(relay.snapshot().source.mode, 'live');
});

test('HTTP 429 suppresses retries on the rate-limited provider during recovery', async (t) => {
  const a = stub('primary'),
    b = stub('backup');
  const relay = createRelay({
    providers: [a, b],
    recording: sample,
    archiveDir: null,
    timing: { heartbeatMs: 3, healthProbeMs: 5, recoveryMs: 10, crossCheckMs: Infinity },
  });
  t.after(() => relay.stop());
  relay.start();
  await until(() => a.ctx);
  const error = Object.assign(Error('limited'), { status: 429, retryMs: 90000 });
  a.ctx.fail(error, false);
  await until(() => b.ctx);
  await wait(50);
  assert.equal(a.attempts, 1);
  assert.equal(relay.snapshot().source.provider, b.name);
});

test('a silent upstream socket fails over without waiting for a block', async (t) => {
  const a = stub('primary'),
    b = stub('backup');
  const relay = createRelay({
    providers: [a, b],
    recording: sample,
    archiveDir: null,
    timing: { heartbeatMs: 3, staleMs: 28, crossCheckMs: Infinity, healthProbeMs: Infinity },
  });
  t.after(() => relay.stop());
  relay.start();
  await until(() => a.ctx);
  await until(() => b.ctx);
  assert.equal(relay.snapshot().source.provider, b.name);
});

test('ten-minute archive reconstructs the starting buffer and ends on the actual observed block', () => {
  const recorder = new FeedRecorder(),
    time = 2_000_000;
  const txs = [tx(1, 2000), tx(2, 2000), tx(3, 2000), tx(4, 2000)];
  recorder.checkpoint(time, { snapshot: snapshot(2000), txs, sequence: 3, source: { provider: 'test' } });
  recorder.record(time + 1000, { type: 'txs', txs: [tx(5, 2001)], seq: 4 });
  recorder.record(time + 5001, { type: 'stats', fastestFee: 0.13, seq: 5 });
  const at = time + SLICE_MS + 5000;
  const block = { type: 'block', ...fakeBlock(101, at / 1000), confirmedTxids: [txid(1)], seq: 6 };
  recorder.record(at, block);
  const result = recorder.endingAt(at, block);
  assert.equal(result.durationMs, SLICE_MS);
  assert.equal(result.startTime * 1000, at - SLICE_MS);
  assert.ok(result.txs.some((i) => i.txid === txid(5)));
  assert.equal(result.events[0].at, 1);
  assert.equal(result.events.at(-1).at, 600000);
  assert.deepEqual(result.events.at(-1).event.confirmedTxids, [txid(1)]);
});

test('Daily assignments remain identical across players and relay restarts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nextblock-archive-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = createArchive(dir, sample);
  const first = a.daily('2026-12-07');
  const reopened = createArchive(dir, { ...sample, id: 'other' }).daily('2026-12-07');
  assert.deepEqual(first, reopened);
  assert.notEqual(first.seed, a.daily('2026-12-08').seed);
  assert.throws(() => a.daily('../2026-12-07'));
  assert.throws(() => a.daily('2026-02-30'));
});

test('the blockchain.info raw-block adapter uses exact hashes and derives a fee percentile only from observed fees', () => {
  const confirmed = {
    n_tx: 3,
    fee: 200,
    tx: [
      { hash: txid(0) },
      { hash: txid(1), fee: 40, weight: 400 },
      { hash: txid(2), fee: 160, weight: 800 },
    ],
  };
  assert.deepEqual(blockchainMembership(confirmed), {
    ids: confirmed.tx.map((item) => item.hash),
    totalFees: 200,
    p10Rate: 0.4,
    medianRate: (0.4 + 0.8) / 2,
  });
  assert.equal(blockchainMembership({ ...confirmed, tx: confirmed.tx.slice(1) }).ids, undefined);
});
