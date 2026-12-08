import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the packaged tape contains ten minutes of ordered, inspectable mainnet data and a closing block', () => {
  const recording = JSON.parse(readFileSync(new URL('../public/data/practice.json', import.meta.url)));
  assert.equal(recording.durationMs, 600000);
  assert.equal(
    Date.parse(recording.provenance.toUTC) - Date.parse(recording.provenance.fromUTC),
    recording.durationMs,
  );
  const offered = new Set(recording.txs.map((tx) => tx.txid));
  assert.ok(offered.size >= 4 && offered.size <= 500);
  let previous = 0;
  for (const { at, event } of recording.events) {
    assert.ok(at >= previous && at <= recording.durationMs);
    previous = at;
    if (event.type === 'txs')
      for (const tx of event.txs) {
        assert.match(tx.txid, /^[0-9a-f]{64}$/);
        assert.ok(tx.vsize > 0 && tx.fee >= 0 && Number.isFinite(tx.rate));
        offered.add(tx.txid);
      }
    if (event.type === 'replaced') {
      offered.delete(event.oldTxid);
      offered.add(event.newTx.txid);
    }
    if (event.type === 'block')
      for (const id of event.confirmedTxids ?? []) assert.ok(offered.delete(id));
  }
  const last = recording.events.at(-1);
  assert.equal(last.at, recording.durationMs);
  assert.equal(last.event.type, 'block');
  assert.equal(last.event.hash, recording.provenance.blockHash);
  assert.equal(last.event.height, recording.provenance.blockHeight);
});
