import { icon, escapeHTML as esc } from './icons.js';
import { TIERS, flagNames } from '../game/index.js';

export const num = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '—');
export const rate = (n) =>
  Number.isFinite(n)
    ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 })
    : '—';
export const clockTime = (seconds) => {
  if (!Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.floor(seconds));
  return Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's';
};
export const shortTime = (s) =>
  Math.floor(s / 60) + ':' + String(Math.max(0, Math.floor(s % 60))).padStart(2, '0');
export const datum = (label, value) =>
  '<div class="detail-row"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
export function payoutReceipt(b, { open = false, explore = true } = {}) {
  const sweep = b.empty ? 'Empty block' : b.estimated ? 'Estimated sweep' : b.exact ? (b.simulated ? 'Simulated matches' : 'Confirmed on-chain') : 'Sweep unavailable';
  const pts = (value) => num(value) + ' pts';
  const network = [
    b.pool,
    Number.isFinite(b.txCount) && num(b.txCount) + (b.txCount === 1 ? ' transaction' : ' transactions'),
    clockTime(b.interval) + ' since last block',
  ].filter(Boolean).join(' · ');
  return `<details class="payout-slip"${open ? ' open' : ''}>
    <summary>
      <span class="payout-heading">${icon('blocks', 14)} Block payout <span>#${num(b.height)}</span></span>
      <strong>+${num(b.payoutPoints)} <small>pts</small></strong>
      <span class="payout-conversion">${b.bankedSats ? num(b.bankedSats) + ' sats → ' + pts(b.bankedSats) : 'No pending fees to bank'}</span>
      <span class="payout-chevron">${icon('down', 14)}</span>
    </summary>
    <div class="payout-breakdown">
      ${datum('Opening wallet', pts(b.walletBefore))}
      ${datum('Fees banked', '+' + pts(b.bankedSats))}
      ${datum(b.estimated ? 'Estimated sweep' : 'Block sweep', '+' + pts(b.sweepPoints))}
      ${b.rowPoints ? datum('Cascade clears', '+' + pts(b.rowPoints)) : ''}
      ${datum('Block subsidy', '+' + pts(b.subsidyBonus))}
      ${datum('Template bonus', '+' + pts(b.feeBonus))}
      ${datum('Closing wallet', pts(b.walletAfter))}
      <p class="payout-source">${esc(sweep)}${b.exact || b.estimated || b.empty ? ' · ' + num(b.confirmedCells) + (b.confirmedCells === 1 ? ' cell swept' : ' cells swept') : ''}<br>${esc(network)}${Number.isFinite(b.totalFees) ? '<br>' + (b.simulated ? 'Simulated miner fees' : 'Miner fees') + ' · ' + num(b.totalFees) + ' sats' : ''}</p>
      ${explore && !b.simulated ? explorer('block', b.hash) : ''}
    </div>
  </details>`;
}
export function explorer(kind, id) {
  if (!/^[0-9a-f]{64}$/i.test(id ?? '') || !['tx', 'block'].includes(kind)) return '';
  return (
    '<a href="https://mempool.space/' +
    kind +
    '/' +
    id +
    '" target="_blank" rel="noopener noreferrer">View ' +
    (kind === 'tx' ? 'transaction' : 'block') +
    ' on explorer ' +
    icon('external', 13) +
    '</a>'
  );
}
export function pieceInfo(piece) {
  const tx = piece.tx,
    types = flagNames(tx);
  const sentences = [
    piece.linked
      ? 'This parent and child are priced together. Place the parent and its child falls next.'
      : 'This transaction uses ' +
        num(tx.vsize) +
        ' virtual bytes and pays ' +
        num(tx.fee) +
        ' sats in fees.',
    'Its ' +
      piece.shape.length +
      '-cell ' +
      piece.name.toLowerCase() +
      ' shape comes from its size and transaction ID.',
  ];
  if (types.length) sentences.push('Detected types include ' + types.slice(0, 4).join(', ') + '.');
  return {
    title: TIERS[piece.tier].name,
    tag: rate(piece.rate) + ' sat/vB',
    body: sentences.join(' '),
    link: explorer('tx', tx.txid) + (piece.linked ? explorer('tx', piece.linked.tx.txid) : ''),
  };
}
export const topics = {
  tray: [
    'Transaction tray',
    'The three cards are waiting transactions. The highest fee rate is selected by default. Choose a better fit or swap once before your falling piece locks.',
  ],
  score: [
    'Wallet',
    'Your wallet holds this run’s score in points. Drops and packed rows pay immediately. When a block is mined, each pending sat becomes one wallet point, alongside sweep and template rewards. Tap a block payout to see the deposit.',
  ],
  fees: [
    'Pending fees',
    'Each transaction cell you clear adds its share of the fee to your pending sats. A mined block collects any fees from its sweep, then banks the whole pending balance at one game point per sat. The wallet and sats belong to this run.',
  ],
  level: [
    'Level',
    'Every ten packed rows raises your level and speeds up gravity. The difficulty multiplier and conditions on the Bitcoin network also affect how fast pieces fall.',
  ],
  difficulty: [
    'Difficulty',
    'Bitcoin retargets every 2,016 blocks. In the game, that countdown takes two minutes of active play. Your next landing sets the new fall speed. Average four seconds per piece and the multiplier rises by 0.25×. Three seconds or faster earns the full 0.50× increase. From 4.5 to 5.5 seconds it holds steady. Slower play eases it by up to 0.15×. Difficulty ranges from 0.75× to 2.50×. Pauses, block sweeps and waiting for pieces stop the countdown.',
  ],
  rows: [
    'Packed rows',
    'Fill all twelve columns in a row to pack it into your template. Consecutive pieces that complete rows build a combo.',
  ],
  template: [
    'Your block',
    'Each packed row fills five percent of your template. Filling it earns a bonus. At the next mined block, your fill determines the subsidy points and template bonus added to your wallet. Pending fees bank at full value.',
  ],
  height: [
    'Block height',
    'Height counts blocks from Bitcoin’s genesis block. A new block sweeps its confirmed transactions from the board and rewards the template you built.',
  ],
  clock: [
    'Block clock',
    'Blocks arrive at unpredictable times, averaging about ten minutes. A long wait adds pressure and may push backlog rows into your well.',
  ],
  mempool: [
    'Mempool',
    'A node’s mempool holds transactions waiting to confirm. One million virtual bytes is roughly one block of space. Your tray samples this waiting room.',
  ],
  rate: [
    'Next-block fee',
    'The fee rate is measured in satoshis per virtual byte. This estimate shows what the feed currently recommends to get into the next block.',
  ],
  tier0: [
    'Backlog',
    'At least eight million virtual bytes are paying more than this transaction. It earns 10 points per cleared cell.',
  ],
  tier1: [
    'Later',
    'Higher-paying transactions take up at least three and under eight million virtual bytes. This tier earns 20 points per cleared cell.',
  ],
  tier2: [
    'Soon',
    'Higher-paying transactions occupy at least one and under three million virtual bytes. This tier earns 40 points per cleared cell.',
  ],
  tier3: [
    'Next block',
    'Less than one million virtual bytes pay a higher fee rate. Its estimated place in the next block earns 80 points per cleared cell.',
  ],
  tier4: [
    'Overpaid',
    'This transaction fits the next-block tier and pays at least ten times the projected first block’s median rate. Each cleared cell earns 200 points.',
  ],
};
export const controlRows = [
  ['Move', '← / →', 'Drag left or right'],
  ['Rotate clockwise', '↑ or X', 'Tap the board'],
  ['Rotate counterclockwise', 'Z', 'Tap with two fingers'],
  ['Soft drop', '↓', 'Drag down slowly'],
  ['Hard drop', 'Space', 'Swipe down quickly'],
  ['Choose the next piece', '1 / 2 / 3', 'Tap a tray card'],
  ['Swap once', 'C, then 1 / 2 / 3', 'Hold a tray card'],
  ['Swap selected', 'C', 'Hold the selected card'],
  ['Pause', 'P or Esc', 'Tap Pause'],
  ['Explain a transaction', 'I', 'Tap a tray card or hold a placed tile'],
];
