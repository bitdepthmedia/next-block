import { sequenceState } from './live.js';
// These events only run in an explicitly labeled, unranked simulator.
let serial = 0;
const fakeId = () => (++serial + 0xdead).toString(16).padStart(64, 'a');
export function inject(game, kind) {
  const feed = (e) => game.feed({ ...e, simulated: true });
  const sample = () => ({
    txid: fakeId(),
    fee: 250,
    vsize: 176,
    rate: 250 / 176,
    firstSeen: game.now,
    flags: '4096',
  });
  if (['block', 'empty', 'halving'].includes(kind)) {
    const placed = game.board
      .flat()
      .filter((c) => c?.kind === 'normal')
      .map((c) => c.txid);
    const ids = [...new Set(placed)].filter((_, i) => i % 2 === 0);
    const empty = kind === 'empty';
    feed({
      type: 'block',
      hash: fakeId(),
      height:
        kind === 'halving'
          ? (Math.floor((game.network.tipHeight ?? 0) / 210000) + 1) * 210000
          : (game.network.tipHeight ?? 0) + 1,
      seenAt: game.now,
      txCount: empty ? 1 : Math.max(2, ids.length + 1),
      pool: 'Simulator',
      totalFees: empty ? 0 : 10000,
      confirmedTxids: empty ? [] : ids,
    });
  } else if (kind === 'slow') feed({ type: 'stats', tipSeenAt: game.now - 2700 });
  else if (kind === 'heat') {
    feed({ type: 'stats', fastestFee: 1, feeBaseline: 1 });
    feed({ type: 'stats', fastestFee: 8, feeBaseline: 1 });
  } else if (kind === 'purge') {
    feed({ type: 'stats', mempool: { minFee: 1, relayFee: 1 } });
    feed({ type: 'stats', mempool: { minFee: 4, relayFee: 1 } });
  } else if (kind === 'difficulty')
    feed({
      type: 'difficultyAdjusted',
      height: Math.ceil((game.network.tipHeight ?? 1) / 2016) * 2016 + ++serial * 2016,
      changePct: -5.7,
    });
  else if (kind === 'outage')
    feed({ type: 'source', mode: 'recorded', provider: 'Simulated outage', dataAgeMs: 31000 });
  else if (kind === 'gap') {
    const last = game.network.seq ?? 0;
    if (sequenceState(last, last + 2) === 'gap')
      feed({ ...game.network, type: 'snapshot', txs: [], seq: last + 2 });
    return 'Sequence gap · the simulator restored its last complete snapshot.';
  } else if (kind === 'linked') {
    const p = sample(),
      c = { ...sample(), fee: 4100, rate: 4100 / 176, parentTxid: p.txid };
    feed({ type: 'linkedPair', parentTx: p, childTx: c, slot: game.selected });
  } else if (kind === 'bump' || kind === 'crumble') {
    const tx =
      kind === 'crumble'
        ? game.board.flat().find((c) => c?.kind === 'normal')?.tx
        : game.tray[game.selected]?.tx;
    if (!tx)
      return kind === 'crumble'
        ? 'Place a piece first to test a board replacement.'
        : 'Choose an occupied tray slot.';
    const fee = Math.round(tx.fee + tx.vsize * Math.max(50, game.network.projectedMedian ?? 1) * 20);
    feed({
      type: 'replaced',
      oldTxid: tx.txid,
      newTx: { ...tx, txid: fakeId(), fee, rate: fee / tx.vsize },
    });
  }
  return '';
}
