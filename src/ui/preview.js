import { shapeForTx, tierClassifier } from '../game/index.js';

// An explicitly labeled attract board illustrates the five materials before a fresh run.
export function attractBoard() {
  const board = Array.from({ length: 20 }, () => Array(12).fill(null));
  const rows = [
    '............',
    '....2.......',
    '...22...3..1',
    '1.32.0..3311',
    '1133.044.312',
    '2311.004.122',
    '2211.233.103',
  ];
  rows.forEach((row, i) =>
    [...row].forEach((tier, x) => {
      if (tier !== '.')
        board[20 - rows.length + i][x] = {
          tier: Number(tier),
          kind: 'normal',
          pieceId: 'preview-' + x + '-' + i,
        };
    }),
  );
  return {
    phase: 'ready',
    board,
    active: {
      x: 5,
      y: 6,
      shape: [
        [0, 0],
        [0, 1],
        [0, 2],
        [1, 2],
      ],
      tier: 3,
      pieceId: 'preview',
    },
    ghostY: 13,
  };
}

export function sampleTray(txs, stats) {
  const tierFor = tierClassifier(stats, txs);
  const candidates = txs.map((tx) => ({
    ...shapeForTx(tx),
    tx,
    tier: tierFor(tx.rate, tx.txid),
    rate: tx.rate,
  }));
  const cards = [];
  for (const target of [3, 2, 1]) {
    const available = candidates.filter((p) => !cards.some((c) => c.tx.txid === p.tx.txid));
    const rank = (p) =>
      Math.abs(p.tier - target) * 8 +
      Math.abs(p.shape.length - 4) +
      Number(cards.some((c) => c.name === p.name)) * 2;
    available.sort((a, b) => rank(a) - rank(b));
    if (available.length) cards.push(available[0]);
  }
  return cards;
}
