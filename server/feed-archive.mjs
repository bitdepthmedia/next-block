import {
  readFileSync,
  readdirSync,
  mkdirSync,
  writeFileSync,
  linkSync,
  unlinkSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { addToBuffer, mergeStats, seedFor, tipFields } from './providers/normalize.mjs';

export const SLICE_MS = 600_000;
const copy = (item) => structuredClone(item);

function valueOnly(event) {
  const { seq, observedAt, ...value } = event;
  return value;
}

function rebuild(checkpoint, beforeStart, start) {
  let snap = copy(checkpoint.snapshot);
  const buffer = new Map(checkpoint.txs.map((tx) => [tx.txid, tx]));
  for (const { at, event } of beforeStart) {
    if (event.type === 'stats' || event.type === 'snapshot') {
      const { type, ...delta } = valueOnly(event);
      snap = mergeStats(snap, delta);
    } else if (event.type === 'txs') addToBuffer(buffer, event.txs, at / 1000);
    else if (event.type === 'block') {
      for (const id of event.confirmedTxids ?? []) buffer.delete(id);
      Object.assign(snap, tipFields(event));
    } else if (event.type === 'replaced') {
      buffer.delete(event.oldTxid);
      addToBuffer(buffer, [event.newTx], at / 1000);
    }
  }
  addToBuffer(buffer, [], start / 1000);
  return { snapshot: { ...snap, type: 'snapshot' }, txs: [...buffer.values()] };
}

export class FeedRecorder {
  checkpoints = [];
  events = [];
  checkpoint(at, envelope) {
    if (this.checkpoints.length && at - this.checkpoints.at(-1).at < 10_000) return;
    this.checkpoints.push({
      at,
      sequence: envelope.sequence,
      snapshot: copy(envelope.snapshot),
      txs: [...envelope.txs],
      provider: envelope.source.provider,
    });
    const cutoff = at - SLICE_MS - 20_000;
    while (this.checkpoints.length > 1 && this.checkpoints[1].at < cutoff) this.checkpoints.shift();
    while (this.events.length && this.events[0].at < this.checkpoints[0].at) this.events.shift();
  }
  reset() {
    this.checkpoints = [];
    this.events = [];
  }
  record(at, event) {
    if (this.checkpoints.length) this.events.push({ at, event });
  }
  endingAt(at, block) {
    const start = at - SLICE_MS;
    const checkpoint = this.checkpoints.findLast((item) => item.at <= start);
    if (!checkpoint) return null;
    const window = this.events.filter((item) => item.event.seq > checkpoint.sequence && item.at <= at);
    const state = rebuild(
      checkpoint,
      window.filter((item) => item.at <= start),
      start,
    );
    if (state.txs.length < 4) return null;
    const timeline = window.filter((item) => item.at > start);
    if (timeline.at(-1)?.event.hash !== block.hash) return null;
    // Retain the complete timestamps and genuine sampled transactions. Stats changing every second
    // can be merged into one update per two seconds without changing any archived transaction.
    const events = [],
      offered = new Set(state.txs.map((tx) => tx.txid));
    for (const item of timeline) {
      const value = valueOnly(item.event);
      if (value.type === 'txs') for (const tx of value.txs) offered.add(tx.txid);
      if (value.type === 'replaced') {
        offered.delete(value.oldTxid);
        offered.add(value.newTx.txid);
      }
      if (value.type === 'block' && value.confirmedTxids) {
        value.confirmedTxids = value.confirmedTxids.filter((id) => offered.has(id));
        for (const id of value.confirmedTxids) offered.delete(id);
      }
      if (value.type === 'source') {
        value.capturedMode = value.mode;
        value.mode = 'recorded';
      }
      const prev = events.at(-1);
      if (value.type === 'stats' && prev?.event.type === 'stats' && item.at - start - prev.at < 2000) {
        prev.event = mergeStats(prev.event, value);
        prev.at = item.at - start;
      } else events.push({ at: item.at - start, event: value });
    }
    const providers = [
      ...new Set([
        checkpoint.provider,
        ...events.filter((item) => item.event.type === 'source').map((item) => item.event.provider),
      ]),
    ];
    return {
      id: 'mainnet-' + block.height + '-' + block.hash.slice(-12),
      source: providers.join(', '),
      seed: seedFor(block.hash),
      startTime: start / 1000,
      durationMs: SLICE_MS,
      ...state,
      events,
      provenance: {
        network: 'Bitcoin mainnet',
        providers,
        fromUTC: new Date(start).toISOString(),
        toUTC: new Date(at).toISOString(),
        blockHash: block.hash,
        blockHeight: block.height,
        recording: 'Observed mempool sample and mainnet block, in relay arrival order.',
      },
    };
  }
}

function writeOnce(path, doc) {
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(doc));
  try {
    linkSync(temp, path);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  } finally {
    unlinkSync(temp);
  }
}

export function createArchive(directory, suppliedPractice) {
  let practice = suppliedPractice;
  const getPractice = () => {
    if (suppliedPractice) return suppliedPractice;
    if (!practice || practice.durationMs < SLICE_MS)
      practice = JSON.parse(
        readFileSync(new URL('../public/data/practice.json', import.meta.url), 'utf8'),
      );
    return practice;
  };
  const dailyCache = new Map();
  function save(recording) {
    if (!directory || !recording) return;
    mkdirSync(directory, { recursive: true });
    const closingDay = new Date(recording.startTime * 1000 + recording.durationMs)
      .toISOString()
      .slice(0, 10);
    // Keep the first complete window captured each UTC day. Every player gets the same
    // immutable tape and a continuous server stores at most one new source tape per day.
    const path = join(directory, 'capture-' + closingDay + '.json');
    if (!existsSync(path)) writeOnce(path, recording);
  }
  function daily(day) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day + 'T00:00:00Z')) ||
      new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day
    )
      throw Error('Invalid UTC date.');
    if (dailyCache.has(day)) return dailyCache.get(day);
    const path = directory && join(directory, 'daily-' + day + '.json');
    let chosen;
    if (path && existsSync(path)) chosen = JSON.parse(readFileSync(path, 'utf8'));
    else {
      let source = getPractice();
      if (directory && existsSync(directory)) {
        const midnight = Date.parse(day + 'T00:00:00Z');
        // Latest complete window before UTC midnight; the initial shipped window seeds new installs.
        const names = readdirSync(directory)
          .filter(
            (name) => /^capture-\d{4}-\d{2}-\d{2}\.json$/.test(name) && name < 'capture-' + day + '.json',
          )
          .sort()
          .reverse();
        for (const name of names) {
          const record = JSON.parse(readFileSync(join(directory, name), 'utf8'));
          if (record.startTime * 1000 + record.durationMs <= midnight) {
            source = record;
            break;
          }
        }
      }
      chosen = { ...source, day, id: day + '-' + source.id, seed: seedFor(day + ':' + source.id) };
      if (path && chosen.durationMs >= SLICE_MS) {
        mkdirSync(directory, { recursive: true });
        writeOnce(path, chosen);
        chosen = JSON.parse(readFileSync(path, 'utf8'));
      }
    }
    if (chosen.durationMs >= SLICE_MS) dailyCache.set(day, chosen);
    if (dailyCache.size > 8) dailyCache.delete(dailyCache.keys().next().value);
    return chosen;
  }
  return { daily, save, practice: getPractice };
}
