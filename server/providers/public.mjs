import {
  median,
  messageTxs,
  normalizeBlock,
  normalizeTx,
  normalizeBlockchainTx,
  mempoolStats,
  wsStats,
  mergeStats,
  knownReplacements,
  verifiedPair,
  blockchainMembership,
  TX_ID,
} from './normalize.mjs';

const fullCaps = {
  hasFlags: true,
  hasHistogram: true,
  hasPool: true,
  hasExactConfirm: true,
  hasRbf: true,
  hasCpfp: true,
};
const esploraCaps = {
  hasFlags: false,
  hasHistogram: true,
  hasPool: false,
  hasExactConfirm: true,
  hasRbf: false,
  hasCpfp: false,
};
const fallbackCaps = { ...esploraCaps, hasHistogram: false };
const seconds = () => Date.now() / 1000;

function makeRequest(fetchImpl) {
  return async function request(url, signal, text = false) {
    const timeout = AbortSignal.timeout(8000);
    const response = await fetchImpl(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        'User-Agent': 'NextBlock/1.0 (Bitcoin browser game relay)',
        Accept: text ? 'text/plain' : 'application/json',
      },
    });
    if (!response.ok) {
      const err = Error('Provider HTTP ' + response.status);
      err.status = response.status;
      if (response.status === 429) {
        const raw = response.headers.get('retry-after');
        err.retryMs = Math.max(60000, Number(raw) * 1000 || Date.parse(raw) - Date.now() || 0);
      }
      throw err;
    }
    return text ? (await response.text()).trim() : response.json();
  };
}

export function createTipCheck(fetchImpl = fetch) {
  const get = makeRequest(fetchImpl);
  let nextCheck = 0;
  return async (signal) => {
    if (Date.now() < nextCheck) return null;
    nextCheck = Date.now() + 3600000;
    // These quota-limited services supply height only. They never drive a sweep.
    const sources = [
      ['https://api.blockchair.com/bitcoin/stats', (data) => data.data?.best_block_height],
      ['https://api.blockcypher.com/v1/btc/main', (data) => data.height],
    ];
    for (const [url, heightOf] of sources) {
      if (signal.aborted) return null;
      try {
        const height = heightOf(await get(url, signal));
        if (Number.isSafeInteger(height) && height > 0) return height;
      } catch {
        /* The next independent tip may still be available. */
      }
    }
    return null;
  };
}

export function createProviders({
  fetchImpl = fetch,
  socketClass = WebSocket,
  mempoolOrigin,
  mempoolSocket,
} = {}) {
  const request = makeRequest(fetchImpl);
  function watchSocket(url, ctx, subscribe, handler) {
    const socket = new socketClass(url);
    const send = (data) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(data));
    };
    const close = () => {
      try {
        socket.close();
      } catch {
        /* Already disconnected */
      }
    };
    ctx.signal.addEventListener('abort', close, { once: true });
    socket.onopen = () => {
      if (ctx.signal.aborted) close();
      else subscribe(send);
    };
    socket.onmessage = ({ data }) => {
      if (ctx.signal.aborted) return;
      try {
        const message = JSON.parse(data);
        handler(message, send);
        ctx.beat();
      } catch (err) {
        ctx.fail(err, true);
      }
    };
    socket.onerror = () => {
      if (!ctx.signal.aborted) ctx.fail(Error('Upstream socket unavailable'), true);
    };
    socket.onclose = () => {
      if (!ctx.signal.aborted) ctx.fail(Error('Upstream socket closed'), true);
    };
  }

  // Each poll schedules its next run after completion. A slow upstream never accumulates requests.
  function every(ms, ctx, fn, immediate = false, required = true) {
    let timer;
    async function run() {
      if (ctx.signal.aborted) return;
      try {
        await fn();
        if (required && !ctx.signal.aborted) ctx.restOK();
      } catch (err) {
        if (!ctx.signal.aborted && (required || err.status === 429 || err.name === 'TimeoutError'))
          ctx.fail(err, false);
      }
      if (!ctx.signal.aborted) timer = setTimeout(run, ms);
    }
    ctx.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    if (immediate) void run();
    else timer = setTimeout(run, ms);
  }

  // A recovery probe subscribes to no transaction stream. It closes on the first valid
  // tip, so a host whose REST endpoint works but whose socket is blocked cannot win failback.
  function probeSocketTip(url, signal) {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
    return new Promise((resolve, reject) => {
      const socket = new socketClass(url);
      let finished = false;
      const finish = (result, err) => {
        if (finished) return;
        finished = true;
        timeout.removeEventListener('abort', abort);
        try {
          socket.close();
        } catch {
          /* Closed during the probe. */
        }
        if (err) reject(err);
        else resolve(result);
      };
      const abort = () => finish(null, Error('Recovery probe timed out'));
      timeout.addEventListener('abort', abort, { once: true });
      if (timeout.aborted) {
        abort();
        return;
      }
      socket.onopen = () => socket.send(JSON.stringify({ action: 'init' }));
      socket.onmessage = ({ data }) => {
        try {
          const msg = JSON.parse(data);
          if (msg.mempoolInfo?.loaded === false) {
            finish(null, Error('Upstream mempool is loading'));
            return;
          }
          const heights = (msg.blocks ?? []).map((b) => b.height).filter(Number.isInteger);
          if (heights.length) finish(Math.max(...heights));
        } catch (err) {
          finish(null, err);
        }
      };
      socket.onclose = socket.onerror = () => finish(null, Error('Recovery socket unavailable'));
    });
  }

  function esplora(name, base, wsUrl) {
    const rich = Boolean(wsUrl);
    const get = (path, signal, text) => request(base + path, signal, text);
    const blocksAt = async (height, signal) => {
      const id = await get('/block-height/' + height, signal, true);
      if (!TX_ID.test(id)) throw Error('Invalid block hash');
      let raw;
      if (rich) {
        try {
          raw = await get('/v1/block/' + id, signal);
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
      return normalizeBlock(raw ?? (await get('/block/' + id, signal)));
    };
    return {
      name,
      socket: rich,
      capabilities: rich ? fullCaps : esploraCaps,
      height: async (signal) => Number(await get('/blocks/tip/height', signal, true)),
      async probe(signal) {
        const checks = [this.height(signal)];
        if (rich) checks.push(probeSocketTip(wsUrl, signal));
        return Math.min(...(await Promise.all(checks)));
      },
      blockAt: blocksAt,
      txids: (hash, signal) => get('/block/' + hash + '/txids', signal),
      async initial(signal) {
        const [init, hist, recent] = await Promise.all([
          get(rich ? '/v1/init-data' : '/blocks', signal),
          get('/mempool', signal),
          get('/mempool/recent', signal),
        ]);
        if (init.mempoolInfo?.loaded === false) throw Error('Upstream mempool is loading');
        const blocks = (rich ? init.blocks : init)
          .map(normalizeBlock)
          .filter(Boolean)
          .sort((a, b) => a.height - b.height);
        const tip = blocks.at(-1);
        if (!tip) throw Error('Upstream has no valid block tip');
        const stats = mergeStats(mempoolStats(hist), rich ? wsStats(init) : {});
        if (rich && blocks.length >= 15)
          stats.feeBaseline = median(blocks.slice(-15).map((b) => b.medianRate));
        if (!rich) {
          stats.projectedMedian = undefined;
          stats.feeBaseline = undefined;
          stats.fastestFee = undefined;
          stats.mempool.minFee = null;
          stats.mempool.relayFee = null;
        }
        const txs = [...(init.transactions ?? []), ...recent]
          .map((tx) => normalizeTx(tx, seconds()))
          .filter(Boolean);
        return { tip, blocks, stats, txs };
      },
      watch(ctx) {
        let recentRbfKey,
          rxRbfKey,
          lastPair = 0,
          sequence,
          lastRichSeen = false,
          lastStats = 0,
          pendingStats = {};
        if (rich)
          watchSocket(
            wsUrl,
            ctx,
            (send) => {
              send({ action: 'init' });
              send({ action: 'want', data: ['blocks', 'stats', 'mempool-blocks'] });
              send({ 'track-mempool-block': 0 });
            },
            (data, send) => {
              if (data.mempoolInfo?.loaded === false) throw Error('Upstream mempool is loading');
              const projected = data['projected-block-transactions'];
              if (data.block) ctx.tip(normalizeBlock(data.block));
              if (data.blocks?.length)
                ctx.tip(
                  data.blocks
                    .map(normalizeBlock)
                    .filter(Boolean)
                    .sort((a, b) => b.height - a.height)[0],
                );
              if (projected?.delta && (sequence === undefined || projected.sequence !== sequence + 1)) {
                sequence = undefined;
                lastRichSeen = false;
                send({ 'track-mempool-block': -1 });
                send({ 'track-mempool-block': 0 });
                if (data.transactions)
                  ctx.txs(messageTxs({ transactions: data.transactions }, seconds()));
              } else {
                const txs = messageTxs(
                  data,
                  seconds(),
                  Boolean(projected?.blockTransactions && !lastRichSeen),
                );
                if (projected) {
                  sequence = projected.sequence;
                  lastRichSeen = true;
                }
                for (const [id, rate, flags] of projected?.delta?.changed ?? []) {
                  const old = ctx.lookup(id);
                  if (old) {
                    const tx = normalizeTx({ ...old, rate, flags }, seconds());
                    if (tx) txs.push(tx);
                  }
                }
                if (txs.length) ctx.txs(txs);
                if (Date.now() - lastPair > 20000) {
                  const child = txs.find(
                    (tx) => (BigInt(tx.flags ?? 0) & (1n << 17n)) !== 0n && !tx.parentTxids,
                  );
                  if (child) {
                    lastPair = Date.now();
                    void get('/v1/cpfp/' + child.txid, ctx.signal)
                      .then((record) => {
                        if (!ctx.signal.aborted)
                          ctx.txs(verifiedPair(record, child.txid, seconds(), ctx.lookup));
                      })
                      .catch((err) => {
                        if ((err.status === 429 || err.name === 'TimeoutError') && !ctx.signal.aborted)
                          ctx.fail(err, false);
                      });
                  }
                }
              }
              pendingStats = mergeStats(pendingStats, wsStats(data));
              if (Date.now() - lastStats >= 2000 && Object.keys(pendingStats).length) {
                ctx.stats(pendingStats);
                pendingStats = {};
                lastStats = Date.now();
              }
              if (data.rbfSummary?.length) rxRbfKey = data.rbfSummary[0].txid;
            },
          );
        every(rich ? 15000 : 7000, ctx, async () => {
          const [pool, height, recent] = await Promise.all([
            get('/mempool', ctx.signal),
            this.height(ctx.signal),
            rich ? [] : get('/mempool/recent', ctx.signal),
          ]);
          if (ctx.signal.aborted) return;
          ctx.stats(mempoolStats(pool));
          if (!rich) ctx.beat();
          if (recent.length) ctx.txs(recent.map((raw) => normalizeTx(raw, seconds())).filter(Boolean));
          if (Number.isInteger(height) && height > ctx.tipHeight())
            ctx.tip(await blocksAt(height, ctx.signal));
        });
        if (rich) {
          every(
            120000,
            ctx,
            async () => {
              const [history, blocks, fees] = await Promise.all([
                get('/v1/statistics/2h', ctx.signal),
                get('/v1/blocks', ctx.signal),
                get('/v1/fees/precise', ctx.signal),
              ]);
              if (!ctx.signal.aborted)
                ctx.stats({
                  inflowBaselineVBps: median(history.map((row) => row.vbytes_per_second)),
                  feeBaseline: median(blocks.map((b) => b.extras?.medianFee)),
                  fastestFee: fees.fastestFee,
                });
            },
            true,
            false,
          );
          every(
            15000,
            ctx,
            async () => {
              if (!rxRbfKey || rxRbfKey === recentRbfKey) return;
              const key = rxRbfKey,
                trees = await get('/v1/replacements', ctx.signal);
              if (!ctx.signal.aborted)
                for (const event of knownReplacements(trees, { has: ctx.issued }, seconds()))
                  ctx.replaced(event);
              recentRbfKey = key;
            },
            false,
            false,
          );
        } else
          every(
            30000,
            ctx,
            async () => {
              const fees = await get('/fee-estimates', ctx.signal);
              if (Number.isFinite(fees['1']) && !ctx.signal.aborted) ctx.stats({ fastestFee: fees['1'] });
            },
            true,
            false,
          );
      },
    };
  }

  const chainRoot = 'https://blockchain.info';
  const blockMembers = new Map();
  function rememberBlock(raw) {
    if (!raw?.hash || !Array.isArray(raw.tx)) return;
    blockMembers.set(raw.hash, blockchainMembership(raw));
    while (blockMembers.size > 3) blockMembers.delete(blockMembers.keys().next().value);
  }
  async function lookupBlockchain(height, signal) {
    const response = await request(chainRoot + '/block-height/' + height + '?format=json', signal);
    const raw = response.blocks.find((block) => block.main_chain) ?? response.blocks[0];
    rememberBlock(raw);
    return normalizeBlock(raw);
  }
  const chain = {
    name: 'blockchain.info',
    socket: true,
    capabilities: fallbackCaps,
    height: async (signal) => Number(await request(chainRoot + '/q/getblockcount', signal, true)),
    blockAt: lookupBlockchain,
    async confirmations(hash, signal) {
      if (!blockMembers.has(hash)) {
        const raw = await request(chainRoot + '/rawblock/' + hash, signal);
        if (raw.hash !== hash) throw Error('Unexpected block hash');
        rememberBlock(raw);
      }
      return blockMembers.get(hash);
    },
    async initial(signal) {
      const [latest, batch] = await Promise.all([
        request(chainRoot + '/latestblock', signal),
        request(chainRoot + '/unconfirmed-transactions?format=json&cors=true', signal),
      ]);
      const tip = normalizeBlock({ ...latest, n_tx: latest.txIndexes?.length });
      if (!tip) throw Error('Upstream has no valid block tip');
      return {
        tip,
        blocks: [tip],
        txs: batch.txs.map((tx) => normalizeBlockchainTx(tx, seconds())).filter(Boolean),
        stats: {
          feeHistogram: [],
          mempool: { count: null, vsize: null, minFee: null, relayFee: null },
          fastestFee: null,
          projectedMedian: null,
        },
      };
    },
    watch(ctx) {
      watchSocket(
        'wss://ws.blockchain.info/inv',
        ctx,
        (send) => {
          send({ op: 'unconfirmed_sub' });
          send({ op: 'blocks_sub' });
        },
        (msg) => {
          if (msg.op === 'utx') {
            const tx = normalizeBlockchainTx(msg.x, seconds());
            if (tx) ctx.txs([tx]);
          } else if (msg.op === 'block') ctx.tip(normalizeBlock(msg.x));
        },
      );
      every(10000, ctx, async () => {
        const h = await this.height(ctx.signal);
        if (h > ctx.tipHeight() && !ctx.signal.aborted) ctx.tip(await lookupBlockchain(h, ctx.signal));
      });
    },
  };
  let primaryHost = 'mempool.space';
  if (mempoolOrigin) primaryHost = new URL(mempoolOrigin).host;
  return [
    esplora(
      primaryHost,
      (mempoolOrigin || 'https://mempool.space/api').replace(/\/+$/, ''),
      mempoolSocket ||
        (mempoolOrigin
          ? mempoolOrigin.replace(/^http/, 'ws').replace(/\/$/, '') + '/v1/ws'
          : 'wss://mempool.space/api/v1/ws'),
    ),
    esplora('mempool.emzy.de', 'https://mempool.emzy.de/api', 'wss://mempool.emzy.de/api/v1/ws'),
    esplora('mempool.bitaroo.net', 'https://mempool.bitaroo.net/api'),
    esplora('mempool.ninja', 'https://mempool.ninja/api'),
    esplora('blockstream.info', 'https://blockstream.info/api'),
    chain,
  ];
}
