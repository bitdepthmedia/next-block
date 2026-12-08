function merge(base, update) {
  const next = { ...base, ...update };
  for (const key of ['mempool', 'difficulty'])
    if (base[key] || update[key]) next[key] = { ...base[key], ...update[key] };
  return next;
}

export function sequenceState(last, next) {
  if (!Number.isSafeInteger(next) || next > last + 1) return 'gap';
  return next <= last ? 'duplicate' : 'next';
}
export class LiveFeed {
  constructor(onChange) {
    this.onChange = onChange;
    this.stats = {};
    this.txs = new Map();
    this.source = null;
    this.history = [];
    this.sequence = 0;
    this.connected = false;
    this.receivedAt = 0;
  }
  replace(envelope) {
    this.stats = envelope.snapshot ?? {};
    this.txs = new Map((envelope.txs ?? []).map((tx) => [tx.txid, tx]));
    this.source = envelope.source;
    this.sequence = envelope.sequence;
    this.seed = envelope.seed;
    this.history = [];
    this.receivedAt = envelope.updatedAt ?? 0;
  }
  connect() {
    const sse = (this.sse = new EventSource('/api/events'));
    sse.addEventListener('open', () => {
      this.connected = true;
      this.onChange('open');
    });
    sse.addEventListener('hello', (message) => {
      const envelope = JSON.parse(message.data);
      this.replace(envelope);
      this.onChange('hello', envelope);
    });
    sse.addEventListener('feed', (message) => {
      const e = JSON.parse(message.data);
      const order = sequenceState(this.sequence, e.seq);
      if (order === 'duplicate') return;
      if (order === 'gap') {
        this.onChange('gap', e);
        sse.close();
        this.connect(); // A new stream supplies a complete hello envelope.
        return;
      }
      this.sequence = e.seq;
      this.history.push(e);
      if (this.history.length > 900) this.history.splice(0, 200);
      if (e.type === 'source') {
        if (this.source && (this.source.mode === 'recorded') !== (e.mode === 'recorded'))
          this.txs.clear();
        this.source = e;
      }
      if (e.type === 'stats' || e.type === 'snapshot')
        this.stats = e.type === 'snapshot' ? e : merge(this.stats, e);
      if (e.type === 'block')
        this.stats = {
          ...this.stats,
          tipHeight: e.height,
          tipHash: e.hash,
          tipSeenAt: e.seenAt,
          tipPool: e.pool,
          tipTxCount: e.txCount,
        };
      const txs = e.type === 'txs' ? e.txs : e.type === 'replaced' ? [e.newTx] : [];
      if (e.type === 'replaced') this.txs.delete(e.oldTxid);
      if (e.type === 'block') for (const id of e.confirmedTxids ?? []) this.txs.delete(id);
      for (const tx of txs) {
        this.txs.delete(tx.txid);
        this.txs.set(tx.txid, tx);
      }
      while (this.txs.size > 500) this.txs.delete(this.txs.keys().next().value);
      this.receivedAt = e.updatedAt ?? e.observedAt ?? Date.now();
      this.onChange('event', e);
    });
    sse.onerror = () => {
      this.connected = false;
      this.onChange('disconnect');
    };
  }
}
export async function request(url, body) {
  const options = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {};
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(9000) });
  if (!res.ok) {
    const message = await res.json().catch(() => ({}));
    throw Error(message.error ?? 'The local relay is unavailable.');
  }
  return res.json();
}
