import { fileURLToPath } from 'node:url';
import { createProviders, createTipCheck } from './providers/public.mjs';
import {
  addToBuffer,
  mergeStats,
  seedFor,
  tipFields,
  TX_ID,
  MAX_TX_AGE,
} from './providers/normalize.mjs';
import { createArchive, FeedRecorder } from './feed-archive.mjs';

const defaults = {
  heartbeatMs: 500,
  staleMs: 15_000,
  offlineMs: 30_000,
  retryBaseMs: 1000,
  healthProbeMs: 15_000,
  recoveryMs: 60_000,
  crossCheckMs: 60_000,
};
const blank = {
  type: 'snapshot',
  tipHeight: null,
  tipHash: null,
  tipSeenAt: null,
  tipPool: null,
  feeHistogram: [],
  mempool: {},
};

export function createRelay(options = {}) {
  const providers =
    options.providers ??
    createProviders({
      mempoolOrigin: process.env.BITBLOCK_MEMPOOL_API,
      mempoolSocket: process.env.BITBLOCK_MEMPOOL_WS,
    });
  const checkExternalTip = options.checkExternalTip ?? (options.providers ? null : createTipCheck());
  const archiveDir =
    options.archiveDir === undefined
      ? fileURLToPath(new URL('../.local/recordings', import.meta.url))
      : options.archiveDir;
  const archive = createArchive(archiveDir, options.recording);
  const timing = { ...defaults, ...options.timing };
  const now = options.now ?? Date.now,
    random = options.random ?? Math.random;
  const recorder = new FeedRecorder(),
    listeners = new Set(),
    history = [],
    buffer = new Map(),
    issued = new Set(),
    unavailable = new Map();
  const health = providers.map(() => ({ waitUntil: 0, fails: 0, okSince: null }));
  let stats = blank,
    tip,
    seed = 0,
    sequence = 0,
    session,
    active = false,
    timer,
    interruptedAt = null,
    lastGood = 0;
  let source = {
    type: 'source',
    provider: 'Recorded session',
    mode: 'recorded',
    updatedAt: 0,
    dataAgeMs: 0,
  };
  let nextRank = 0,
    lastProbe = 0,
    lastCrossCheck = 0,
    busyProbe = false,
    busyCheck = false;

  function snapshot() {
    if (source.mode === 'recorded') {
      let replay;
      try {
        replay = archive.practice();
      } catch {
        /* Bootstrapping a new recorder without a packaged tape. */
      }
      const time = (replay?.startTime ?? 0) * 1000;
      return {
        snapshot: replay?.snapshot ?? { ...blank },
        txs: replay?.txs ?? [],
        source: {
          ...source,
          provider: replay?.source ?? source.provider,
          updatedAt: time,
          dataAgeMs: Math.max(0, now() - time),
        },
        sequence,
        seed: replay?.seed ?? seed,
        updatedAt: time,
      };
    }
    addToBuffer(buffer, [], now() / 1000);
    return {
      snapshot: stats,
      txs: [...buffer.values()],
      source: { ...source, updatedAt: lastGood, dataAgeMs: Math.max(0, now() - lastGood) },
      sequence,
      seed,
      updatedAt: lastGood,
    };
  }

  function publish(payload, at = now()) {
    const event = { ...payload, seq: ++sequence, observedAt: at };
    history.push(event);
    if (history.length > 512) history.shift();
    if (source.mode !== 'recorded') recorder.record(at, event);
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        listeners.delete(listener);
      }
    }
    return event;
  }

  function retireCandidates(ids) {
    const until = now() + MAX_TX_AGE * 1000;
    for (const id of ids) {
      // A cached "recent" endpoint can replay a mined or replaced transaction during failover.
      unavailable.delete(id);
      unavailable.set(id, until);
      issued.delete(id);
      buffer.delete(id);
    }
  }
  function ingest(txs) {
    const added = addToBuffer(
      buffer,
      txs.filter((tx) => tx && !unavailable.has(tx.txid)),
      now() / 1000,
    );
    if (!added.length) return;
    for (const tx of added) issued.add(tx.txid);
    publish({ type: 'txs', txs: added });
  }

  function updateStats(delta) {
    const clean = Object.fromEntries(Object.entries(delta).filter(([, v]) => v !== undefined));
    stats = mergeStats(stats, clean);
    if (Object.keys(clean).length) publish({ ...clean, type: 'stats' });
  }

  function cooldown(rank, err, at) {
    const h = health[rank];
    h.okSince = null;
    h.waitUntil = Math.max(h.waitUntil, at + Math.max(60000, err.retryMs ?? 0));
  }

  async function fetchMatches(s, block, observedAt) {
    if (block.txCount === 1) return { confirmedTxids: [] };
    const own = providers[s.rank];
    const others = own.txids
      ? providers.filter((p, i) => p !== own && p.txids && health[i].waitUntil <= now())
      : [];
    // Some providers expose full transactions instead of Esplora's list of hashes.
    if (own.confirmations) {
      try {
        const detail = await own.confirmations(block.hash, s.controller.signal);
        const { ids, ...fees } = detail ?? {};
        if (ids?.length === block.txCount)
          return { ...fees, blockIds: ids, confirmedTxids: ids.filter((id) => issued.has(id)) };
        if (Number.isFinite(fees.p10Rate)) return { ...fees, estimated: true };
      } catch (err) {
        if (err.status === 429 || err.name === 'TimeoutError') s.pendingHealthError = err;
      }
    }
    for (const p of own.txids ? [own, ...others] : []) {
      if (s.controller.signal.aborted) return null;
      try {
        const ids = await p.txids(block.hash, s.controller.signal);
        if (!Array.isArray(ids) || ids.length !== block.txCount || !ids.every((id) => TX_ID.test(id)))
          throw Error('Incomplete block transaction list');
        return { blockIds: ids, confirmedTxids: ids.filter((id) => issued.has(id)) };
      } catch (err) {
        if (p === own && err.name === 'TimeoutError') s.pendingHealthError = err;
        if (err.status === 429) {
          if (p === own) s.pendingHealthError = err;
          cooldown(providers.indexOf(p), err, observedAt);
        }
      }
    }
    return Number.isFinite(block.p10Rate)
      ? { estimated: true, p10Rate: block.p10Rate }
      : { confirmationUnavailable: true };
  }

  async function deliverTip(s, candidate, observedAt) {
    if (session !== s || !candidate || !tip || candidate.height <= tip.height) return;
    const api = providers[s.rank];
    const first = Math.max(tip.height + 1, candidate.height - 2);
    for (let height = first; height <= candidate.height; height++) {
      const b = height === candidate.height ? candidate : await api.blockAt(height, s.controller.signal);
      if (session !== s || !b || height !== b.height) return;
      const exact = await fetchMatches(s, b, observedAt);
      if (session !== s || !exact) return;
      const previous = tip;
      const caughtUp = s.catchingUp || height < candidate.height;
      tip = { ...b, seenAt: caughtUp ? Math.min(observedAt / 1000, b.seenAt) : observedAt / 1000 };
      const { blockIds, ...confirmation } = exact;
      retireCandidates(blockIds ?? []);
      stats = { ...stats, ...tipFields(tip) };
      const event = publish({ type: 'block', ...tip, ...confirmation }, Math.max(now(), observedAt));
      const replay = recorder.endingAt(event.observedAt, event);
      if (replay) {
        try {
          archive.save(replay);
          options.onRecording?.(replay);
        } catch (err) {
          options.onError?.(err);
        }
      }
      if (height % 2016 === 0) {
        let prior = previous;
        if (prior.height !== height - 1 || !(prior.difficultyValue > 0)) {
          try {
            prior = await api.blockAt(height - 1, s.controller.signal);
          } catch {
            prior = null;
          }
        }
        if (session === s && prior?.difficultyValue > 0 && b.difficultyValue > 0)
          publish({
            type: 'difficultyAdjusted',
            height,
            changePct: 100 * (b.difficultyValue / prior.difficultyValue - 1),
          });
      }
    }
    if (session === s && s.pendingHealthError) fail(s, s.pendingHealthError, true);
  }

  function queueTip(s, block) {
    if (!block || !tip || block.height <= tip.height || s.queued.has(block.hash)) return;
    s.queued.add(block.hash);
    const receivedAt = now();
    s.tipTasks = s.tipTasks
      .then(() => deliverTip(s, block, receivedAt))
      .catch((err) => {
        if (session === s) fail(s, err, false);
      })
      .finally(() => s.queued.delete(block.hash));
  }

  function fail(s, error, immediate) {
    if (session !== s || s.controller.signal.aborted) return;
    if (!immediate && error.status !== 429 && error.name !== 'TimeoutError' && ++s.restFailures < 2)
      return;
    const h = health[s.rank];
    const backoff = Math.min(60_000, timing.retryBaseMs * 2 ** Math.min(h.fails, 6));
    h.fails++;
    h.okSince = null;
    h.waitUntil = Math.max(
      h.waitUntil,
      now() +
        (error.status === 429 ? Math.max(60000, error.retryMs ?? 0) : backoff * (0.8 + random() * 0.4)),
    );
    s.controller.abort();
    session = undefined;
    nextRank = (s.rank + 1) % providers.length;
    interruptedAt ??= now();
    if (source.mode !== 'recorded' && !source.stale) {
      source = {
        ...source,
        stale: true,
        mode: 'degraded',
        updatedAt: lastGood,
        dataAgeMs: Math.max(0, now() - lastGood),
      };
      publish(source);
    }
    queueMicrotask(tick);
  }

  function activate(rank) {
    if (!active) return;
    if (session) session.controller.abort();
    const s = {
      rank,
      controller: new AbortController(),
      established: false,
      lastMessage: now(),
      restFailures: 0,
      queued: new Set(),
      tipTasks: Promise.resolve(),
    };
    session = s;
    const api = providers[rank];
    void (async () => {
      try {
        const init = await api.initial(s.controller.signal);
        if (session !== s || !active) return;
        if (!init.tip || (tip && tip.height - init.tip.height >= 2))
          throw Error('Upstream tip is behind');
        s.established = true;
        s.establishedAt = s.lastMessage = lastGood = now();
        if (!api.socket) interruptedAt = null;
        if (!tip) {
          tip = init.tip;
          seed = seedFor('mainnet:' + tip.hash);
        } else if (tip.hash === init.tip.hash) tip = { ...tip, ...init.tip, seenAt: tip.seenAt };
        // Keep the issued ledger across failover. Remove market fields the new source cannot supply.
        stats = {
          ...blank,
          ...init.stats,
          ...tipFields(tip),
          type: 'snapshot',
          capabilities: api.capabilities,
        };
        source = {
          type: 'source',
          provider: api.name,
          mode: rank ? 'degraded' : 'live',
          stale: false,
          updatedAt: now(),
          dataAgeMs: 0,
          capabilities: api.capabilities,
        };
        publish(source);
        publish(stats);
        ingest(init.txs);
        recorder.checkpoint(now(), snapshot());
        if (init.tip.height > tip.height) {
          s.catchingUp = true;
          queueTip(s, init.tip);
          await s.tipTasks;
          s.catchingUp = false;
        }
        if (session !== s) return;
        const valid =
          (fn) =>
          (...args) => {
            if (session === s && !s.controller.signal.aborted) return fn(...args);
          };
        api.watch({
          signal: s.controller.signal,
          tipHeight: () => tip.height,
          beat: valid(() => {
            s.lastMessage = lastGood = now();
            interruptedAt = null;
          }),
          restOK: valid(() => {
            s.restFailures = 0;
            if (!api.socket) s.lastMessage = lastGood = now();
          }),
          fail: valid((err, immediate) => fail(s, err, immediate)),
          stats: valid(updateStats),
          txs: valid(ingest),
          tip: valid((b) => queueTip(s, b)),
          issued: (id) => issued.has(id),
          lookup: (id) => buffer.get(id),
          replaced: valid((event) => {
            if (!issued.has(event.oldTxid) || unavailable.has(event.newTx.txid)) return;
            retireCandidates([event.oldTxid]);
            issued.add(event.newTx.txid);
            addToBuffer(buffer, [event.newTx], now() / 1000);
            publish(event);
          }),
        });
      } catch (err) {
        fail(s, err, true);
      }
    })();
  }

  async function checkHigher(s, at) {
    if (!s.rank || busyProbe || at - lastProbe < timing.healthProbeMs) return;
    lastProbe = at;
    busyProbe = true;
    try {
      // Recovery probes check tip responsiveness. Only the active provider gets a transaction subscription.
      for (let i = 0; i < s.rank && session === s; i++) {
        const h = health[i];
        if (h.waitUntil > at) continue;
        try {
          const candidate = providers[i];
          const height = await (candidate.probe
            ? candidate.probe(s.controller.signal)
            : candidate.height(s.controller.signal));
          if (!Number.isInteger(height) || height < tip.height - 1) throw Error('Stale tip');
          h.okSince ??= at;
          if (at - h.okSince >= timing.recoveryMs && session === s) {
            activate(i);
            break;
          }
        } catch (err) {
          h.okSince = null;
          if (err.status === 429) cooldown(i, err, at);
        }
      }
    } finally {
      busyProbe = false;
    }
  }

  async function crossCheck(s, at) {
    if (busyCheck || at - lastCrossCheck < timing.crossCheckMs || providers.length < 2) return;
    lastCrossCheck = at;
    busyCheck = true;
    const peers = providers.filter((p, i) => i !== s.rank && health[i].waitUntil <= at);
    peers.sort((a, b) => Number(b.name === 'blockstream.info') - Number(a.name === 'blockstream.info'));
    try {
      let height;
      for (const peer of peers) {
        if (session !== s) return;
        try {
          const found = await peer.height(s.controller.signal);
          if (Number.isInteger(found) && found > 0) {
            height = found;
            break;
          }
        } catch (err) {
          if (err.status === 429) cooldown(providers.indexOf(peer), err, at);
        }
      }
      if (height === undefined && session === s) height = await checkExternalTip?.(s.controller.signal);
      if (session === s && Number.isInteger(height) && height - tip.height >= 2)
        fail(s, Error('Tip cross-check failed'), true);
    } finally {
      busyCheck = false;
    }
  }

  function tick() {
    if (!active) return;
    const at = now();
    for (const [id, expires] of unavailable) {
      if (expires > at) break;
      unavailable.delete(id);
    }
    if (interruptedAt !== null && at - interruptedAt >= timing.offlineMs && source.mode !== 'recorded') {
      const archiveTime = archive.practice().startTime * 1000;
      source = {
        type: 'source',
        provider: archive.practice().source,
        mode: 'recorded',
        stale: false,
        updatedAt: archiveTime,
        dataAgeMs: Math.max(0, at - archiveTime),
      };
      recorder.reset();
      publish(source);
    }
    if (!session) {
      for (let k = 0; k < providers.length; k++) {
        const rank = (nextRank + k) % providers.length;
        if (health[rank].waitUntil <= at) {
          activate(rank);
          return;
        }
      }
      return;
    }
    const s = session;
    if (!s.established) return;
    if (at - s.lastMessage >= timing.staleMs) {
      fail(s, Error('No fresh messages'), true);
      return;
    }
    if (at - s.establishedAt >= timing.recoveryMs) health[s.rank].fails = 0;
    recorder.checkpoint(at, snapshot());
    void checkHigher(s, at);
    void crossCheck(s, at);
  }

  function subscribe(callback, afterSeq) {
    if (Number.isInteger(afterSeq) && afterSeq < sequence) {
      if (!history.length || afterSeq < history[0].seq - 1)
        callback({ type: 'resync', ...snapshot(), seq: sequence, observedAt: now() });
      else for (const event of history) if (event.seq > afterSeq) callback(event);
    }
    listeners.add(callback);
    return () => listeners.delete(callback);
  }
  return {
    snapshot,
    subscribe,
    daily: archive.daily,
    start() {
      if (!active) {
        active = true;
        tick();
        timer = setInterval(tick, timing.heartbeatMs);
      }
    },
    stop() {
      active = false;
      session?.controller.abort();
      session = undefined;
      clearInterval(timer);
      listeners.clear();
    },
  };
}
