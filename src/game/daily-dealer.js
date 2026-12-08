import { CONFIG, networkPatch } from './config.js';
import { seededRandom, TxPool } from './transactions.js';

// Each challenge has one pre-dealt order. The dealer samples the archived market
// on its own clock, so a player's drop speed cannot change which IDs it draws.
function* dealRecording(tape, seed) {
  const pool = new TxPool(seededRandom(seed));
  let market = networkPatch({}, tape.snapshot);
  pool.add(tape.txs, tape.startTime);
  const closing = tape.events.findLastIndex((entry) => entry.event.type === 'block');
  const end = closing < 0 ? tape.events.length : closing;
  let next = 0,
    at = 0,
    cells = 0,
    number = 0;

  function advance(time) {
    at = Math.max(at, Math.min(time, tape.durationMs));
    while (next < end && tape.events[next].at <= at) {
      const { event, at: received } = tape.events[next++];
      const now = tape.startTime + received / 1_000;
      if (event.type === 'snapshot' || event.type === 'stats') {
        market = networkPatch(event.type === 'snapshot' ? {} : market, event);
      }
      if (event.txs) pool.add(event.txs, now);
      if (event.type === 'replaced') {
        pool.retire(event.oldTxid);
        pool.add([event.newTx], now);
      }
      if (event.type === 'block') for (const id of event.confirmedTxids || []) pool.retire(id);
    }
  }

  for (;;) {
    // The archive's size curve uses the space already dealt. Every player gets
    // the same size bands; their actual cleared rows still set speed and score.
    const dealLevel = 1 + Math.floor(cells / (CONFIG.columns * CONFIG.rowsPerLevel));
    advance(Math.max(0, number - CONFIG.dailyOpeningDeals + 1) * CONFIG.dailyDealMs);
    let piece;
    do {
      const { minFee, relayFee } = market.mempool;
      piece = pool.draw(
        dealLevel,
        market,
        Number.isFinite(minFee) && Number.isFinite(relayFee) && minFee > relayFee,
      );
      if (!piece) {
        if (next >= end || tape.events[next].at > tape.durationMs) return;
        advance(tape.events[next].at);
      }
    } while (!piece);
    cells += piece.size + (piece.linked?.size || 0);
    piece.dealIndex = number++;
    piece.pricedAt = tape.startTime + at / 1_000;
    yield piece;
  }
}

export class DailyDealer {
  constructor(tape, seed) {
    this.deals = dealRecording(tape, seed);
    this.observed = new Set(tape.txs.map((tx) => tx.txid));
    this.pending = null;
    this.exhausted = false;
  }

  observe(txs) {
    for (const tx of txs || []) if (tx?.txid) this.observed.add(tx.txid);
  }

  take(playerPool, purging) {
    while (!this.exhausted) {
      if (!this.pending) {
        const next = this.deals.next();
        if (next.done) {
          this.exhausted = true;
          break;
        }
        this.pending = next.value;
      }
      const piece = this.pending;
      const ids = piece.linked ? [piece.tx.txid, piece.linked.tx.txid] : [piece.tx.txid];
      if (
        ids.some((id) => playerPool.used.has(id) || playerPool.excluded.has(id)) ||
        (purging && piece.tier === 0)
      ) {
        this.pending = null;
        continue;
      }
      // Fast play cannot reveal a transaction before it appears in the tape.
      if (ids.some((id) => !this.observed.has(id))) return null;
      this.pending = null;
      for (const id of ids) playerPool.used.add(id);
      return piece;
    }
    return null;
  }
}
