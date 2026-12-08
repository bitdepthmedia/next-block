export const TX_ID = /^[0-9a-f]{64}$/;
export const BUFFER_SIZE = 500;
export const MAX_TX_AGE = 20 * 60;
const numeric = (value) => typeof value === 'number' && Number.isFinite(value);
const compact = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined));

export function median(values) {
  const sorted = values.filter(numeric).sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

export function normalizeTx(raw, seenAt) {
  if (!raw) return null;
  const [txid, fee, vsize, , suppliedRate, flags, time] = Array.isArray(raw)
    ? raw
    : [raw.txid, raw.fee, raw.vsize, 0, raw.rate, raw.flags, raw.time ?? raw.firstSeen];
  if (!TX_ID.test(txid) || !numeric(fee) || fee < 0 || !numeric(vsize) || vsize <= 0) return null;
  const mask =
    (typeof flags === 'string' && /^\d+$/.test(flags)) || (Number.isSafeInteger(flags) && flags >= 0)
      ? String(flags)
      : undefined;
  const parents = raw.parentTxids?.filter((id) => TX_ID.test(id));
  return compact({
    txid,
    fee,
    vsize,
    rate: numeric(suppliedRate) && suppliedRate >= 0 ? suppliedRate : fee / vsize,
    firstSeen: numeric(time) && time > 0 ? time : seenAt,
    flags: mask,
    parentTxids: parents?.length ? parents : undefined,
    estimatedVsize: raw.estimatedVsize || undefined,
  });
}

export function normalizeBlockchainTx(tx, seenAt) {
  const inputs = tx?.inputs?.map((input) => input.prev_out?.value);
  const outputs = tx?.out?.map((out) => out.value);
  if (!inputs?.length || !outputs?.length || !inputs.every(numeric) || !outputs.every(numeric))
    return null;
  const sum = (items) => items.reduce((total, value) => total + value, 0);
  return normalizeTx(
    {
      txid: tx.hash,
      fee: sum(inputs) - sum(outputs),
      vsize: tx.weight ? tx.weight / 4 : tx.size,
      time: tx.time,
      estimatedVsize: !tx.weight,
    },
    seenAt,
  );
}

export function normalizeBlock(block) {
  if (
    !block ||
    !TX_ID.test(block.id ?? block.hash) ||
    !Number.isInteger(block.height) ||
    !numeric(block.timestamp ?? block.time)
  )
    return null;
  const extras = block.extras || {};
  return compact({
    hash: block.id ?? block.hash,
    height: block.height,
    timestamp: block.timestamp ?? block.time,
    seenAt: block.timestamp ?? block.time,
    txCount: block.tx_count ?? block.nTx ?? block.n_tx,
    totalFees: extras.totalFees ?? block.fee,
    reward: extras.reward,
    pool: extras.pool?.name,
    medianRate: extras.medianFee,
    p10Rate: extras.feeRange?.[1],
    difficultyValue: block.difficulty,
  });
}

export function histogram(rows) {
  return Array.isArray(rows)
    ? rows
        .filter(
          (row) => Array.isArray(row) && numeric(row[0]) && row[0] >= 0 && numeric(row[1]) && row[1] >= 0,
        )
        .sort((a, b) => b[0] - a[0])
    : [];
}

export function mempoolStats(mempool) {
  return compact({
    feeHistogram: histogram(mempool?.fee_histogram),
    mempool: mempool ? compact({ count: mempool.count, vsize: mempool.vsize }) : undefined,
  });
}

export function wsStats(data) {
  const m = data.mempoolInfo,
    da = data.da;
  return compact({
    inflowVBps: data.vBytesPerSecond,
    fastestFee: data.fees?.fastestFee,
    projectedMedian: data['mempool-blocks']?.[0]?.medianFee,
    mempool: m
      ? compact({ count: m.size, vsize: m.bytes, minFee: m.mempoolminfee, relayFee: m.minrelaytxfee })
      : undefined,
    difficulty: da
      ? compact({
          progressPct: da.progressPercent,
          estChangePct: da.difficultyChange,
          remainingBlocks: da.remainingBlocks,
          nextRetargetHeight: da.nextRetargetHeight,
          previousChangePct: da.previousRetarget,
        })
      : undefined,
    usd: data.conversions?.USD,
  });
}

export function mergeStats(base, delta) {
  const result = { ...base, ...delta };
  if (delta.mempool) result.mempool = { ...base.mempool, ...delta.mempool };
  if (delta.difficulty) result.difficulty = { ...base.difficulty, ...delta.difficulty };
  return result;
}

export function tipFields(block) {
  return {
    tipHeight: block.height,
    tipHash: block.hash,
    tipSeenAt: block.seenAt,
    tipTimestamp: block.timestamp,
    tipPool: block.pool ?? null,
    pool: block.pool ?? null,
    tipTxCount: block.txCount ?? null,
  };
}

// Full projected-block snapshots are sorted by package rate. Select by observed arrival instead.
export function messageTxs(data, seenAt, initial = false) {
  const projected = data['projected-block-transactions'];
  const rich = projected?.blockTransactions ?? projected?.delta?.added ?? [];
  const newest = rich
    .map((row) => normalizeTx(row, seenAt))
    .filter((tx) => tx && tx.firstSeen >= seenAt - MAX_TX_AGE)
    .sort((a, b) => a.firstSeen - b.firstSeen || a.txid.localeCompare(b.txid))
    .slice(initial ? -BUFFER_SIZE : -8);
  const ordered = new Map(newest.map((tx) => [tx.txid, tx]));
  for (const row of data.transactions ?? []) {
    const tx = normalizeTx(row, seenAt);
    if (tx && tx.firstSeen >= seenAt - MAX_TX_AGE)
      ordered.set(tx.txid, { ...tx, ...ordered.get(tx.txid) });
  }
  return [...ordered.values()].slice(-BUFFER_SIZE);
}

export function addToBuffer(buffer, txs, seenAt) {
  const added = [];
  for (const tx of txs) {
    if (!tx || tx.firstSeen < seenAt - MAX_TX_AGE) continue;
    const old = buffer.get(tx.txid);
    if (
      old &&
      (!tx.flags || old.flags === tx.flags) &&
      (!tx.parentTxids || old.parentTxids?.join() === tx.parentTxids.join()) &&
      old.rate === tx.rate
    )
      continue;
    const next = { ...old, ...tx, firstSeen: Math.min(old?.firstSeen ?? tx.firstSeen, tx.firstSeen) };
    buffer.set(tx.txid, next);
    added.push(next);
  }
  for (const [id, tx] of buffer) if (tx.firstSeen < seenAt - MAX_TX_AGE) buffer.delete(id);
  while (buffer.size > BUFFER_SIZE) buffer.delete(buffer.keys().next().value);
  return added;
}

export function seedFor(value) {
  let hash = 2166136261;
  for (const c of String(value)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return hash >>> 0;
}

export function knownReplacements(trees, issued, now) {
  const matches = [];
  for (const tree of trees ?? []) {
    if (tree.mined) continue;
    const tx = normalizeTx(tree.tx, now);
    if (!tx) continue;
    const queue = [...(tree.replaces ?? [])];
    while (queue.length) {
      const old = queue.pop();
      if (issued.has(old.tx?.txid) && old.tx.fee < tx.fee)
        matches.push({ type: 'replaced', oldTxid: old.tx.txid, newTx: tx });
      queue.push(...(old.replaces ?? []));
    }
  }
  return matches;
}

// A cluster's parents are indices into the same cluster. Only a documented direct edge with a
// higher-paying child qualifies. Merely seeing the CPFP transaction-type bits cannot establish a pair.
export function verifiedPair(cpfp, childId, seenAt, lookup) {
  const cluster = cpfp?.cluster?.txs;
  if (!Array.isArray(cluster)) return [];
  const child = cluster.find((tx) => tx.txid === childId);
  if (child?.parents?.length !== 1) return [];
  const parent = cluster[child.parents[0]];
  if (!parent || parent.parents?.length) return [];
  const make = (tx) =>
    normalizeTx(
      {
        ...lookup(tx.txid),
        txid: tx.txid,
        fee: tx.fee,
        vsize: tx.weight / 4,
        rate: tx.fee / (tx.weight / 4),
      },
      seenAt,
    );
  const a = make(parent),
    b = make(child);
  if (!a || !b || b.rate <= a.rate) return [];
  return [a, { ...b, parentTxids: [a.txid] }];
}

export function blockchainMembership(raw) {
  const txs = Array.isArray(raw?.tx) ? raw.tx : [];
  const ids = txs.map((tx) => tx.hash);
  const rates = txs
    .slice(1)
    .filter((tx) => numeric(tx.fee) && tx.fee >= 0 && tx.weight > 0)
    .map((tx) => (tx.fee * 4) / tx.weight)
    .sort((a, b) => a - b);
  return compact({
    ids: txs.length === raw?.n_tx && ids.every((id) => TX_ID.test(id)) ? ids : undefined,
    totalFees: numeric(raw?.fee) ? raw.fee : undefined,
    p10Rate: rates.length ? rates[Math.floor((rates.length - 1) * 0.1)] : undefined,
    medianRate: median(rates),
  });
}
