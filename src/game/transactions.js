import { CONFIG, FLAG_NAMES } from './config.js';

const CUTS = [120, 160, 260, 600, 2_000];
const definitions = [
  [],
  [['Single', ['#']]],
  [['Domino', ['##']]],
  [
    ['Straight three', ['###']],
    ['Corner', ['#.', '##']],
  ],
  [
    ['Straight four', ['####']],
    ['Square', ['##', '##']],
    ['T', ['###', '.#.']],
    ['L', ['#.', '#.', '##']],
    ['Mirrored L', ['.#', '.#', '##']],
    ['S', ['.##', '##.']],
    ['Z', ['##.', '.##']],
  ],
  [
    ['Straight five', ['#####']],
    ['L five', ['#.', '#.', '#.', '##']],
    ['P', ['##', '##', '#.']],
    ['T five', ['###', '.#.', '.#.']],
    ['U', ['#.#', '###']],
    ['V', ['#..', '#..', '###']],
  ],
  [['Batch', ['###', '###']]],
];

const shapes = definitions.map((group) =>
  group.map(([name, pattern]) => ({
    name,
    shape: pattern.flatMap((row, y) =>
      Array.from(row).flatMap((cell, x) => (cell === '#' ? [[x, y]] : [])),
    ),
  })),
);

export function sizeForVsize(vsize) {
  const index = CUTS.findIndex((limit) => vsize <= limit);
  return index < 0 ? 6 : index + 1;
}

export function shapeForTx(tx) {
  const size = sizeForVsize(tx.vsize);
  const index = parseInt(tx.txid.slice(0, 8), 16) % shapes[size].length;
  const { name, shape } = shapes[size][index];
  const mirror = size === 5 && (index === 1 || index === 2) && parseInt(tx.txid.at(-1), 16) & 1;
  if (!mirror) return { name, shape: shape.map((point) => [...point]) };
  const right = Math.max(...shape.map(([x]) => x));
  return { name: `Mirrored ${name}`, shape: shape.map(([x, y]) => [right - x, y]) };
}

export function rotateShape(shape, clockwise = true) {
  const right = Math.max(...shape.map(([x]) => x));
  const bottom = Math.max(...shape.map(([, y]) => y));
  return shape.map(([x, y]) => (clockwise ? [bottom - y, x] : [y, right - x]));
}

export function flagNames(tx) {
  if (!tx?.flags) return [];
  let flags;
  try {
    flags = BigInt(tx.flags);
  } catch {
    return [];
  }
  if (flags < 0n) return [];
  return FLAG_NAMES.filter(([bit]) => (flags & (1n << BigInt(bit))) !== 0n).map(([, name]) => name);
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function weightedIndex(weights, random) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let pick = random() * total;
  for (let i = 0; i < weights.length; i++) {
    pick -= weights[i];
    if (pick < 0) return i;
  }
  return weights.findLastIndex((weight) => weight > 0);
}

function cleanTx(input, now) {
  if (
    !input ||
    !/^[a-f\d]{64}$/i.test(input.txid) ||
    !Number.isFinite(input.vsize) ||
    input.vsize <= 0 ||
    !Number.isFinite(input.fee) ||
    input.fee < 0
  )
    return null;
  const rate = Number.isFinite(input.rate) && input.rate >= 0 ? input.rate : input.fee / input.vsize;
  const firstSeen = Number.isFinite(input.firstSeen) ? input.firstSeen : now;
  return { ...input, txid: input.txid.toLowerCase(), rate, firstSeen };
}

export function tierClassifier(network, buffer) {
  // Cumulative depths make a fractional fee lookup logarithmic even on a busy node.
  const histogram = (network.feeHistogram || [])
    .filter((b) => Number.isFinite(b[0]) && b[1] >= 0)
    .slice()
    .sort((a, b) => b[0] - a[0]);
  const ranked =
    !histogram.length ||
    (network.mempool?.vsize != null && network.mempool.vsize < CONFIG.depthThresholds[0]);
  if (ranked) {
    const rates = [...buffer].sort((a, b) => b.rate - a.rate || (a.txid < b.txid ? -1 : 1));
    return (rate, txid = '') => {
      let lo = 0,
        hi = rates.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const tx = rates[mid];
        if (tx.rate > rate || (tx.rate === rate && tx.txid < txid)) lo = mid + 1;
        else hi = mid;
      }
      const rank = lo / Math.max(1, rates.length);
      return rank < 0.25 ? 3 : rank < 0.55 ? 2 : rank < 0.85 ? 1 : 0;
    };
  }
  const cumulative = [0];
  for (const [, vsize] of histogram) cumulative.push(cumulative.at(-1) + vsize);
  return (rate) => {
    let lo = 0,
      hi = histogram.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (histogram[mid][0] > rate) lo = mid + 1;
      else hi = mid;
    }
    const depth = cumulative[lo];
    if (depth < CONFIG.depthThresholds[0])
      return network.projectedMedian > 0 && rate >= network.projectedMedian * CONFIG.overpaidFactor
        ? 4
        : 3;
    if (depth < CONFIG.depthThresholds[1]) return 2;
    return depth < CONFIG.depthThresholds[2] ? 1 : 0;
  };
}

function makePiece(tx, tier, rate = tx.rate) {
  const { name, shape } = shapeForTx(tx);
  return { tx, tier, rate, shape, name, size: shape.length, age: 0, pieceId: tx.txid };
}

function packagesFor(available) {
  const linked = new Map();
  // A flag only identifies a participant. Its actual parent ID establishes the pair.
  for (const child of available.values()) {
    const parents = child.parentTxids || (child.parentTxid ? [child.parentTxid] : []);
    if (parents.length !== 1) continue;
    const parent = available.get(parents[0]);
    if (
      !parent ||
      child.txid === parent.txid ||
      child.fee / child.vsize <= parent.fee / parent.vsize ||
      parent.parentTxid ||
      parent.parentTxids?.length
    )
      continue;
    const existing = linked.get(parent.txid);
    if (!existing || child.fee / child.vsize > existing.fee / existing.vsize)
      linked.set(parent.txid, child);
  }
  return linked;
}

export class TxPool {
  constructor(random) {
    this.random = random;
    this.recent = new Map();
    this.overflow = new Map();
    this.used = new Set();
    this.excluded = new Set();
  }

  add(txs, now) {
    for (const input of txs || []) {
      const tx = cleanTx(input, now);
      if (!tx || this.excluded.has(tx.txid)) continue;
      const old = this.recent.get(tx.txid);
      if (old) {
        this.recent.set(tx.txid, { ...old, ...tx, firstSeen: Math.min(old.firstSeen, tx.firstSeen) });
      } else {
        this.overflow.delete(tx.txid);
        this.recent.set(tx.txid, tx);
        if (this.recent.size > CONFIG.bufferSize) {
          const [id, evicted] = this.recent.entries().next().value;
          this.recent.delete(id);
          if (!this.used.has(id)) this.overflow.set(id, evicted);
          if (this.overflow.size > CONFIG.bufferSize)
            this.overflow.delete(this.overflow.keys().next().value);
        }
      }
    }
  }

  prune(now) {
    for (const buffer of [this.recent, this.overflow]) {
      for (const [id, tx] of buffer) if (now - tx.firstSeen > CONFIG.maxTxAgeSeconds) buffer.delete(id);
    }
  }

  retire(txid) {
    this.recent.delete(txid);
    this.overflow.delete(txid);
    this.excluded.add(txid);
  }

  specific(input, network, now) {
    const tx = cleanTx(input, now);
    if (!tx || this.used.has(tx.txid) || this.excluded.has(tx.txid)) return null;
    this.add([tx], now);
    const classify = tierClassifier(network, this.recent.values());
    this.used.add(tx.txid);
    return makePiece(tx, classify(tx.rate, tx.txid));
  }

  draw(level, network, purge) {
    const available = new Map([...this.recent].filter(([id]) => !this.used.has(id)));
    if (!available.size) return this.oldestUnused(network, purge);
    const all = [...this.recent.values()];
    const classify = tierClassifier(network, all);
    const linked = packagesFor(available);
    const bundledChildren = new Set([...linked.values()].map((child) => child.txid));
    const counts = [0, 0, 0, 0, 0];
    for (const tx of all) counts[classify(tx.rate, tx.txid)]++;
    const candidates = [];
    for (const tx of available.values()) {
      if (bundledChildren.has(tx.txid)) continue;
      const child = linked.get(tx.txid);
      const rate = child ? (tx.fee + child.fee) / (tx.vsize + child.vsize) : tx.rate;
      const tier = classify(rate, tx.txid);
      if (purge && tier === 0) continue;
      candidates.push({ tx, tier, size: sizeForVsize(tx.vsize), rate, child });
    }
    if (!candidates.length) return this.oldestUnused(network, purge);
    const sizeMix = CONFIG.sizeMix[level < 4 ? 0 : level < 9 ? 1 : 2];
    const size = weightedIndex(sizeMix, this.random) + 1;
    const distance = candidates.reduce(
      (best, item) => Math.min(best, Math.abs(item.size - size)),
      Infinity,
    );
    const bucket = candidates.filter((item) => Math.abs(item.size - size) === distance);
    const tierBuckets = Array.from({ length: 5 }, () => []);
    for (const item of bucket) tierBuckets[item.tier].push(item);
    const weights = counts.map((actual, tier) =>
      tierBuckets[tier].length ? (CONFIG.targetTierMix[tier] + actual / all.length) / 2 : 0,
    );
    // A newly linked package can reach a tier absent from the individual transaction rates.
    const options = weights.some(Boolean) ? tierBuckets[weightedIndex(weights, this.random)] : bucket;
    const { tx, tier, rate, child } = options[Math.floor(this.random() * options.length)];
    return this.issue(tx, tier, rate, child);
  }

  oldestUnused(network, purge) {
    // Between provider connections, recover still-fresh entries displaced from
    // the rolling sample before consuming them. A transaction is never reissued.
    if (!this.overflow.size) return null;
    const classify = tierClassifier(network, this.recent.values());
    const linked = packagesFor(this.overflow);
    const children = new Set([...linked.values()].map((child) => child.txid));
    for (const tx of this.overflow.values()) {
      if (this.used.has(tx.txid) || children.has(tx.txid)) continue;
      const child = linked.get(tx.txid);
      const rate = child ? (tx.fee + child.fee) / (tx.vsize + child.vsize) : tx.rate;
      const tier = classify(rate, tx.txid);
      if (!purge || tier > 0) return this.issue(tx, tier, rate, child);
    }
    return null;
  }

  issue(tx, tier, rate, child) {
    const piece = makePiece(tx, tier, rate);
    this.used.add(tx.txid);
    this.overflow.delete(tx.txid);
    if (child) {
      this.used.add(child.txid);
      this.overflow.delete(child.txid);
      piece.linked = makePiece(child, tier, rate);
    }
    return piece;
  }
}
