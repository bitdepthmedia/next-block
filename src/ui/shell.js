import { icon } from './icons.js';
import { CONFIG } from '../game/config.js';
export const modes = {
  live: {
    title: ['Live', 'mining'],
    label: 'Live mainnet',
    description: 'Pack real Bitcoin transactions into the next block.',
    action: 'Start mining',
  },
  daily: {
    title: ['Daily', 'block'],
    label: 'Daily block',
    description: 'One recorded block. The same ten-minute challenge for every miner.',
    action: 'Play daily block',
  },
  practice: {
    title: ['Practice'],
    label: 'Practice',
    description: 'Learn the controls with recorded transactions and room to recover.',
    action: 'Start practice',
  },
  remote: {
    title: ['2-player', 'online'],
    label: '2-player online',
    description: 'Play a friend on the same recorded Bitcoin market. The first player to top out loses.',
    action: 'Create match',
  },
};
const telemetry = (topic, glyph, label, id) =>
  '<button class="reading" data-info="' +
  topic +
  '">' +
  icon(glyph, 15) +
  '<span class="reading-label">' +
  label +
  '</span><strong id="' +
  id +
  '">—</strong></button>';
const key = (text) => '<kbd>' + text + '</kbd>';
const keys = [
  ['← →', 'Move'],
  ['↑', 'Rotate'],
  ['↓', 'Soft drop'],
  ['Space', 'Hard drop'],
  ['1–3', 'Select'],
  ['C', 'Swap'],
];
export function shell() {
  return `
<header class="mast">
  <div class="mast-inner">
    <a href="#play" class="wordmark" aria-label="Next Block home" data-page="play"><img src="/mark.svg" alt="" width="35" height="35"/><span>NEXT BLOCK</span></a>
    <nav class="pages" aria-label="Main"><button data-page="play" class="current">Play</button><button data-page="leaderboard" aria-label="Leaderboard">${icon('cup', 19)}<span>Leaderboard</span></button><button data-page="guide" aria-label="Field guide">${icon('book', 19)}<span>Field guide</span></button></nav>
    <div class="tools"><button id="sound" class="icon-button" aria-label="Mute sound">${icon('volume', 20)}</button><button id="settings" class="icon-button" aria-label="Settings">${icon('settings', 21)}</button></div>
  </div>
</header>
<section class="network" aria-label="Bitcoin network">
  <div class="network-inner"><button id="source" class="feed-badge" data-info="source"><i></i><span id="source-text">CONNECTING</span><span id="small-source" aria-hidden="true">FEED</span></button>
    ${telemetry('height', 'blocks', 'Block', 'height')}${telemetry('clock', 'clock', 'Last block', 'age')}${telemetry('mempool', 'layers', 'Waiting', 'mempool')}${telemetry('rate', 'fee', 'Next fee', 'rate')}
  </div>
</section>
<main class="stage" id="play">
  <section class="left-rail" aria-label="Run status">
    <div class="mode-hero">
      <h1 id="mode-title"><span>Live</span><span>mining</span></h1><div class="title-line"></div>
      <label class="mode-picker">${icon('layers', 15)}<span class="sr-only">Game mode</span><select id="mode" aria-label="Game mode"><option value="live">Live mainnet</option><option value="daily">Daily block</option><option value="practice">Practice</option></select>${icon('down', 15)}</label>
      <p id="mode-description">Pack real Bitcoin transactions into the next block.</p>
      <button id="primary" class="primary"><span id="primary-icon">${icon('play', 15)}</span><span id="primary-text">Start mining</span><span id="primary-key">${icon('enter', 14)}</span></button>
    </div>
    <div class="run-stats"><button class="score stat-button" data-info="score"><span class="section-label">Wallet <small>pts</small></span><strong id="score">0</strong></button>
      <div class="stat-pair"><button class="stat-button" data-info="level"><span class="section-label">Level</span><strong id="level">01</strong></button><button class="stat-button" data-info="rows"><span class="section-label">Rows</span><strong id="rows">00</strong></button></div>
      <button class="fees stat-button" data-info="fees"><span class="section-label">Pending fees</span><b>${icon('bitcoin', 16)}<span id="fees">0</span><small>sats</small><small id="usd"></small></b></button>
    </div>
    <div id="opponent-readout" class="opponent-readout" role="group" aria-labelledby="opponent-label" hidden>
      <span id="opponent-label" class="section-label">Opponent</span>
      <span class="opponent-metric">Score <strong id="opponent-score">0</strong></span>
      <span class="opponent-metric">Level <strong id="opponent-level">01</strong></span>
    </div>
    <button class="template-meter" data-info="template"><span class="meter-square" aria-hidden="true"><i id="sq-fill"></i></span><span class="meter-main"><span class="meter-line"><b>Your block</b><strong id="fill">0%</strong></span><span class="meter-track"><i id="meter-fill"></i></span></span></button>
  </section>
  <section class="well-wrap" aria-label="Game board">
    <div class="machine"><div class="bolt tl"></div><div class="bolt tr"></div><div class="bolt bl"></div><div class="bolt br"></div>
      <div class="well-head">
        <div class="well-readout">
          <button id="block-event" class="event-card" hidden></button>
          <div class="board-label"><span>${icon('blocks', 14)} Block template</span><small><span id="well-state">Preview</span>12 × 18</small></div>
        </div>
        <button class="pace-readout" data-info="difficulty" aria-labelledby="difficulty-label pace-value" aria-describedby="pace-next">
          <span><span id="difficulty-label">Difficulty</span> <b id="pace-value">1.00×</b></span>
          <small id="pace-next"><span id="retarget-count">${CONFIG.epochBlocks.toLocaleString('en-US')}</span> <span id="retarget-unit">blocks</span><span id="retarget-suffix"> to retarget</span></small>
        </button>
      </div>
      <div class="well-body"><div id="board" role="img" aria-label="12 by 18 falling-block playfield" aria-describedby="board-description" tabindex="0"></div><span class="sr-only" id="board-description">Preview. Start a run for an empty board.</span>
        <div id="board-overlay" class="board-overlay" hidden></div>
        <section id="remote-overlay" class="board-overlay remote-overlay" aria-labelledby="remote-title" hidden>
          <h2 id="remote-title" tabindex="-1">2-player online</h2>
          <p id="remote-status"></p>
          <p id="remote-result" class="remote-result" hidden></p>
          <div id="remote-invite" class="remote-invite" hidden>
            <input id="remote-link" aria-label="Invite link" readonly>
            <button id="remote-copy" type="button">Copy link</button>
          </div>
          <button id="remote-action" type="button" class="primary"></button>
          <button id="remote-exit" type="button" class="subtle">Back to modes</button>
        </section>
      </div>
      <div class="well-foot"><i></i><span></span><i></i></div>
    </div>
  </section>
  <aside class="right-rail" aria-label="Transactions and fees">
    <div class="rail-head"><h2>Transaction tray</h2><button data-info="tray" class="small-icon" aria-label="About the transaction tray">${icon('info', 16)}</button></div>
    <div id="tray" class="tray"><div class="loading-slot"></div><div class="loading-slot"></div><div class="loading-slot"></div></div>
    <div id="last-payout" hidden></div>
    <aside id="inspector" class="inspector" aria-label="Explainer" hidden></aside>
    <div class="legend"><div class="legend-head"><h3>Fee tiers</h3><span>PTS / CELL</span></div><div id="tiers"></div></div>
    <button id="network-stats" class="rail-action">${icon('pulse', 17)} Network stats ${icon('right', 14)}</button>
  </aside>
  <footer class="control-deck"><button data-page="guide" class="control-label">${icon('keys', 17)} Controls</button><div class="keyline">${keys.map(([a, b]) => '<span>' + key(a) + ' ' + b + '</span>').join('')}</div><button id="mobile-controls" class="touch-link" data-page="guide">Touch controls ${icon('right', 13)}</button></footer>
</main>
<div id="announcement" class="sr-only" aria-live="polite" aria-atomic="true"></div>
<dialog id="panel" class="panel" aria-labelledby="panel-title"><div class="panel-inner"><header><h2 id="panel-title"></h2><button id="panel-close" class="icon-button" aria-label="Close">${icon('close', 20)}</button></header><div id="panel-body"></div></div></dialog>`;
}
