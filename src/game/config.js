export const RULESET = 'wallet-v1';

export const CONFIG = Object.freeze({
  columns: 12,
  visibleRows: 18,
  hiddenRows: 2,
  traySize: 3,
  trayMaxAge: 8,
  bufferSize: 500,
  maxTxAgeSeconds: 1_200,
  lockDelay: 500,
  maxLockResets: 10,
  repeatDelay: 170,
  repeatInterval: 50,
  baseFall: 1_000,
  minimumFall: 80,
  levelFallFactor: 0.87,
  rowsPerLevel: 10,
  paceWindowMs: 120_000,
  paceTargetMs: 5_000,
  paceToleranceMs: 500,
  paceMaxRisePct: 50,
  paceMaxDropPct: 15,
  paceMinPct: 75,
  paceMaxPct: 250,
  liveSpeedMin: 0.8,
  liveSpeedMax: 1.6,
  speedEaseMs: 3_000,
  congestionMin: 0.9,
  congestionMax: 1.25,
  clockMax: 1.3,
  clockStartsAtMinutes: 5,
  clockPerMinute: 0.02,
  heatMax: 2,
  spikeHeat: 1.5,
  backlogStartSeconds: 600,
  backlogEverySeconds: 60,
  maxBacklogRows: 6,
  fullTemplateRows: 20,
  fullTemplatePoints: 5_000,
  feeBonusRatio: 0.25,
  blockFreezeMs: 1_200,
  epochBlocks: 2_016,
  maxDifficultyChange: 10,
  halvingBlocks: 210_000,
  depthThresholds: [1_000_000, 3_000_000, 8_000_000],
  overpaidFactor: 10,
  targetTierMix: [0.15, 0.3, 0.3, 0.25, 0],
  sizeMix: [
    [10, 20, 30, 35, 5, 0],
    [8, 15, 27, 35, 12, 3],
    [5, 12, 25, 35, 18, 5],
  ],
  kicks: [
    [0, 0],
    [-1, 0],
    [1, 0],
    [0, -1],
    [-2, 0],
    [2, 0],
  ],
  tickMs: 10,
  dailyOpeningDeals: 12,
  dailyDealMs: 300,
});

export const TIERS = [
  { id: 0, name: 'Backlog', color: '#8c9bad', points: 10, mark: '·' },
  { id: 1, name: 'Later', color: '#5c92ef', points: 20, mark: '/' },
  { id: 2, name: 'Soon', color: '#58c9a5', points: 40, mark: '‖' },
  { id: 3, name: 'Next block', color: '#ff943e', points: 80, mark: '⌜' },
  { id: 4, name: 'Overpaid', color: '#fcf2cb', points: 200, mark: '✧' },
];

export const FLAG_NAMES = [
  [0, 'Replace-by-fee'],
  [4, 'Version 3'],
  [5, 'Nonstandard'],
  [9, 'Bare multisig'],
  [12, 'SegWit'],
  [14, 'Taproot'],
  [16, 'CPFP parent'],
  [17, 'CPFP child'],
  [18, 'Fee bump'],
  [24, 'OP_RETURN'],
  [26, 'Inscription'],
  [32, 'CoinJoin'],
  [33, 'Consolidation'],
  [34, 'Batch payout'],
];

export const FIELD_GUIDE = {
  'Replace-by-fee':
    'A sender can broadcast a replacement for an unconfirmed transaction. Raising the fee can make the replacement more attractive to a miner.',
  'Version 3':
    'This transaction uses version 3 and is subject to a special set of relay rules. The rules make small packages of related transactions easier for nodes to evaluate.',
  Nonstandard:
    'Nodes have rules for which transactions they usually relay. Miners may still include a valid transaction that falls outside those usual policies.',
  'Bare multisig':
    'This script lists several public keys and requires a specified number of signatures. The signing rule appears directly in the output script.',
  SegWit:
    'This transaction uses a native SegWit public-key-hash output or input. SegWit accounts for signatures with a lower weight when measuring block space.',
  Taproot:
    'This transaction uses Taproot. Taproot lets some complex spending conditions look similar to an ordinary single-signature payment when everyone agrees.',
  'CPFP parent':
    'Another unconfirmed transaction spends an output of this one. A miner must include the parent first if both are to confirm in the same block.',
  'CPFP child':
    'This transaction spends an unconfirmed output. A high child fee can make the parent and child attractive to include together.',
  'Linked pair':
    'A child spends an output of an unconfirmed parent. The tray shows their total fee divided by their combined virtual size. Placing the parent sends the child down next.',
  'Fee bump':
    'A higher-fee transaction replaced an earlier unconfirmed transaction. The replacement has its own transaction ID.',
  OP_RETURN:
    'An OP_RETURN output carries data and cannot be spent. Its bytes still take up space in a block.',
  Inscription:
    'This transaction carries content inside Bitcoin witness data. Those bytes contribute to the transaction’s weight.',
  CoinJoin:
    'A CoinJoin combines inputs and outputs from multiple participants in a single transaction. It can make the relationship between a payer and a recipient harder to infer.',
  Consolidation:
    'This transaction combines several small spendable outputs into fewer outputs. Future spending can then require fewer inputs.',
  'Batch payout':
    'A single transaction pays multiple recipients. They share the overhead, which can use less block space than separate transactions.',
  'Empty block':
    'This block contained only its coinbase transaction. The miner received the subsidy and confirmed no waiting payments.',
  'Slow block':
    'More than thirty minutes passed between blocks. Ten minutes is the long-run average, and individual waiting times can vary widely.',
  'Difficulty adjustment':
    'Every 2,016 blocks, Bitcoin adjusts its proof-of-work target using the time taken by the previous epoch. The long-run target is about ten minutes per block.',
  Halving:
    'At this block height the subsidy decreased. Bitcoin halves the newly issued amount every 210,000 blocks.',
  'Fee spike':
    'The current fast fee recommendation rose above the recent block-fee baseline. The game rewards cleared rows more while demand is elevated.',
  'Mempool purge':
    'This node raised its minimum mempool fee above its usual relay minimum. Low-fee transactions can be dropped locally while remaining on other nodes.',
};

export const clamp = (low, high, value) => Math.max(low, Math.min(high, value));

export function networkPatch(current, patch) {
  const { type, txs, ...fields } = patch;
  return {
    ...current,
    ...fields,
    mempool: { ...current.mempool, ...fields.mempool },
    difficulty: { ...current.difficulty, ...fields.difficulty },
  };
}

export function difficultySpeed(changePct) {
  if (!Number.isFinite(changePct)) return 1;
  return 1 + clamp(-CONFIG.maxDifficultyChange, CONFIG.maxDifficultyChange, changePct) / 100;
}

export function subsidySats(height) {
  const halvings = Math.max(0, Math.floor(height / CONFIG.halvingBlocks));
  return halvings >= 64 ? 0 : Math.floor(5_000_000_000 / 2 ** halvings);
}

export function feeHeat(network) {
  if (!(network.feeBaseline > 0 && network.fastestFee > 0)) return 1;
  return clamp(1, CONFIG.heatMax, 1 + Math.log10(Math.max(1, network.fastestFee / network.feeBaseline)));
}

export function speedTarget(network, ageSeconds) {
  const { inflowVBps, inflowBaselineVBps } = network;
  const congestion =
    inflowBaselineVBps > 0 && Number.isFinite(inflowVBps)
      ? clamp(
          CONFIG.congestionMin,
          CONFIG.congestionMax,
          1 + (0.25 * (inflowVBps - inflowBaselineVBps)) / inflowBaselineVBps,
        )
      : 1;
  const clock = clamp(
    1,
    CONFIG.clockMax,
    1 + CONFIG.clockPerMinute * Math.max(0, ageSeconds / 60 - CONFIG.clockStartsAtMinutes),
  );
  return clamp(
    CONFIG.liveSpeedMin,
    CONFIG.liveSpeedMax,
    congestion * clock * (1 + 0.1 * (feeHeat(network) - 1)),
  );
}
