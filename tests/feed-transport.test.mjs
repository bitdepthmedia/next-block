import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviders } from '../server/providers/public.mjs';

test('a projected-block sequence gap requests a fresh snapshot and ignores the missing delta chain', async () => {
  let socket;
  class LocalSocket {
    constructor() {
      socket = this;
      this.readyState = 1;
      this.sent = [];
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = 3;
    }
  }
  const controllers = new AbortController(),
    seen = [];
  const id = (n) => n.toString(16).padStart(64, '0'),
    stamp = Date.now() / 1000;
  const tx = (n) => [id(n), 20, 145.25, 500, 0.1377, 4096, stamp];
  const p = createProviders({
    socketClass: LocalSocket,
    fetchImpl: async (url) => Response.json(url.endsWith('fees/precise') ? { fastestFee: 0.14 } : []),
  })[0];
  p.watch({
    signal: controllers.signal,
    beat() {},
    restOK() {},
    fail(err) {
      throw err;
    },
    tipHeight: () => 1,
    tip() {},
    issued() {
      return false;
    },
    replaced() {},
    lookup() {},
    stats() {},
    txs(items) {
      seen.push(...items.map((item) => item.txid));
    },
  });
  try {
    socket.onopen();
    assert.deepEqual(socket.sent.slice(0, 3), [
      { action: 'init' },
      { action: 'want', data: ['blocks', 'stats', 'mempool-blocks'] },
      { 'track-mempool-block': 0 },
    ]);
    const send = (data) =>
      socket.onmessage({ data: JSON.stringify({ 'projected-block-transactions': data }) });
    send({ sequence: 90, blockTransactions: [tx(1)] });
    send({ sequence: 92, delta: { added: [tx(2)] } });
    assert.deepEqual(socket.sent.slice(-2), [
      { 'track-mempool-block': -1 },
      { 'track-mempool-block': 0 },
    ]);
    send({ sequence: 95, blockTransactions: [tx(3)] });
    send({ sequence: 96, delta: { added: [tx(4)] } });
    assert.deepEqual(seen, [id(1), id(3), id(4)]);
  } finally {
    controllers.abort();
  }
});
