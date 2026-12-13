import { icon, escapeHTML as esc } from './icons.js';
import { datum, clockTime, num, controlRows, shortTime, explorer, payoutReceipt, topics } from './content.js';
import { FIELD_GUIDE, CONFIG, subsidySats } from '../game/index.js';

export function panels(ctx) {
  const node = document.querySelector('#panel'),
    name = document.querySelector('#panel-title'),
    body = document.querySelector('#panel-body');
  let page = '',
    tab = '',
    explanation,
    autoResume = false,
    token = 0;
  function open(which, section) {
    ctx.closeInspector();
    if (!node.open) {
      autoResume = ctx.game()?.phase === 'playing';
      if (autoResume) ctx.pause();
      node.showModal();
    }
    page = which;
    tab = section ?? { guide: 'play', leaderboard: 'daily' }[which] ?? '';
    draw();
  }
  function close(resume = true) {
    if (!node.open) return;
    const play = autoResume && resume;
    autoResume = false;
    node.close();
    page = '';
    token++;
    if (play && ctx.game()?.phase === 'paused') ctx.pause();
    if (ctx.game()?.phase === 'playing') ctx.focusBoard();
  }
  node.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  node.addEventListener('click', (e) => {
    if (e.target === node) {
      const r = node.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    }
  });
  document.querySelector('#panel-close').onclick = () => close();
  const btn = (act, label, primary = false) =>
    '<button class="' +
    (primary ? 'primary' : 'secondary') +
    '" data-act="' +
    act +
    '">' +
    label +
    '</button>';
  const tabs = (list) =>
    '<div class="tabs">' +
    list
      .map(
        ([id, label]) =>
          '<button data-tab="' +
          id +
          '" aria-pressed="' +
          (tab === id) +
          '" class="' +
          (tab === id ? 'active' : '') +
          '">' +
          label +
          '</button>',
      )
      .join('') +
    '</div>';
  const prefToggle = (key, title) =>
    '<label class="settings-row"><span>' +
    title +
    '</span><input data-pref="' +
    key +
    '" type="checkbox" ' +
    (ctx.prefs[key] ? 'checked' : '') +
    '></label>';
  const slider = (key, title) =>
    '<label class="settings-row"><span>' +
    title +
    '</span><input type="range" min="0" max="100" value="' +
    ctx.prefs[key] +
    '" data-pref="' +
    key +
    '"></label>';
  function guide() {
    const links = tabs([
      ['play', 'How to play'],
      ['collection', 'Collection'],
      ['about', 'About'],
    ]);
    if (tab === 'collection') {
      const entries = ctx.collection(),
        all = [...new Set([...Object.keys(FIELD_GUIDE), ...entries])];
      all.sort((a, b) => Number(entries.has(b)) - Number(entries.has(a)) || a.localeCompare(b));
      return (
        links +
        '<p>' +
        num(entries.size) +
        ' entries discovered. Pack a transaction or witness an event to add it to your book.</p>' +
        all
          .map(
            (k) =>
              '<details class="book-row"><summary>' +
              esc(k) +
              '<small>' +
              (entries.has(k) ? 'DISCOVERED' : 'UNSEEN') +
              '</small></summary><p>' +
              esc(
                FIELD_GUIDE[k] ??
                  'This mining pool produced a block you witnessed. A pool combines miners’ work and distributes its mining rewards.',
              ) +
              '</p></details>',
          )
          .join('')
      );
    }
    if (tab === 'about')
      return (
        links +
        '<div class="guide-copy"><p>Next Block is a falling-block arcade built from a selection of real Bitcoin transactions. Piece size comes from virtual bytes. Fee rate determines the material and points.</p><p>Live data comes from the public mempool.space service, community mempool instances, Blockstream Esplora, and Blockchain.com. Practice and Daily Block replay observed mainnet transactions. Sats collected here are a game statistic.</p><p>Board renderer · ' +
        esc(ctx.backend()) +
        '</p><a href="https://mempool.space/" rel="noopener noreferrer" target="_blank">Explore the mempool ' +
        icon('external', 13) +
        '</a></div>'
      );
    return (
      links +
      '<div class="guide-copy"><h3>Pack the block</h3><p>Move and rotate the falling transaction to fill a row across all twelve columns. Its fee tier sets the points per cell. Choose from the tray when a different shape fits better.</p><h3>' +
      esc(topics.difficulty[0]) + '</h3><p>' + esc(topics.difficulty[1]) +
      '</p><h3>When a block is mined</h3><p>Your pending sats bank into your wallet at one point each. The sweep pays double for confirmed cells and collects their fees. Backlog clears and loose cells fall. Rows packed this way count toward the same payout. A fuller template earns a larger subsidy and template bonus. Open the block payout receipt for the breakdown.</p><h3>Controls</h3>' +
      controlRows
        .map(
          ([label, k, t]) =>
            '<div class="detail-row"><span>' +
            esc(label) +
            '<br><small>' +
            esc(t) +
            '</small></span><kbd>' +
            esc(k) +
            '</kbd></div>',
        )
        .join('') +
      '</div>'
    );
  }
  function settings() {
    return (
      '<label class="settings-row"><span>Leaderboard name</span><input type="text" maxlength="22" value="' +
      esc(ctx.prefs.name) +
      '" data-pref="name" placeholder="Guest miner" autocomplete="off"></label>' +
      prefToggle('ghost', 'Landing outline') +
      prefToggle('reduce', 'Reduced motion') +
      prefToggle('dollars', 'Show fee value in USD') +
      prefToggle('muted', 'Mute all sound') +
      slider('effects', 'Effects volume') +
      slider('music', 'Music volume') +
      (ctx.online() ? '' : '<div class="button-row">' + btn('simulator', 'Feed simulator') + '</div>')
    );
  }
  function stats() {
    const n = ctx.network(),
      height = n.tipHeight,
      da = n.difficulty ?? {};
    const pct = da.progressPct ?? (Number.isFinite(height) ? ((height % 2016) / 2016) * 100 : null);
    const next = Number.isFinite(height) ? (Math.floor(height / 210000) + 1) * 210000 : null;
    return (
      datum('Block height', num(height)) +
      datum('Last mining pool', n.tipPool || n.pool || 'Unavailable') +
      datum('Time since last block', clockTime(ctx.age())) +
      datum('Mempool', num(n.mempool?.count) + ' transactions') +
      datum(
        'Waiting space',
        Number.isFinite(n.mempool?.vsize)
          ? (n.mempool.vsize / 1e6).toFixed(2) +
              ' MvB · about ' +
              Math.ceil(n.mempool.vsize / 1e6) +
              ' blocks'
          : 'Unavailable',
      ) +
      datum('Difficulty epoch', Number.isFinite(pct) ? pct.toFixed(1) + '% complete' : 'Unavailable') +
      (Number.isFinite(pct) ? '<progress max="100" value="' + pct + '"></progress>' : '') +
      datum(
        'Blocks to retarget',
        num(da.remainingBlocks ?? (Number.isFinite(height) ? 2016 - (height % 2016) : null)),
      ) +
      datum(
        'Next halving',
        next ? num(next) + ' · ' + num(next - height) + ' blocks away' : 'Unavailable',
      ) +
      datum(
        'Current subsidy',
        Number.isFinite(height) ? subsidySats(height) / 1e8 + ' BTC' : 'Unavailable',
      ) +
      datum('Scoring heat', (ctx.game()?.heat ?? 1).toFixed(2) + '×') +
      (ctx.simulating() ? '' : explorer('block', n.tipHash))
    );
  }
  function results() {
    const result = ctx.result();
    if (!result) return '';
    const { summary: r, rankText } = result;
    const events = r.blocks.slice().reverse()
      .map((b) => payoutReceipt(b, { explore: !ctx.simulating() }))
      .join('');
    return (
      '<div class="section-label">Final wallet</div><div class="result-score">' +
      num(r.score) +
      ' <small>points</small></div><p>' +
      esc({ topOut: 'The stack reached the spawn area.', retired: 'Run ended.' }[r.reason] ?? r.reason) +
      '</p>' +
      (events ? '<div class="result-events" aria-label="Block payouts">' + events + '</div>' : '') +
      datum('Level / packed rows', r.level + ' / ' + r.rows) +
      datum('Fees banked', num(r.bankedSats) + ' sats') +
      datum('Unbanked fees', num(r.pendingSats) + ' sats') +
      datum('Template fill', Math.round(r.fill * 100) + '%') +
      datum('Best combo', num(r.bestCombo)) +
      datum('Transactions confirmed', num(r.confirmed)) +
      datum('Blocks witnessed', num(r.blocks.length)) +
      (r.newEntries.length
        ? '<h3>New collection entries</h3><p>' + r.newEntries.map(esc).join(' · ') + '</p>'
        : '') +
      '<p class="info-note">' +
      esc(r.learning) +
      '</p><p class="info-note" id="rank-status">' +
      esc(rankText) +
      '</p>' +
      '<div class="button-row">' +
      btn('again', icon('play', 13) + ' Play again', true) +
      btn('share', icon('share', 14) + ' Share result') +
      btn('ladder', 'Leaderboard') +
      '</div>'
    );
  }
  function simulator() {
    if (!ctx.simulating())
      return (
        '<p>Replay the recorded feed at a different speed or inject a network event. The simulator opens a separate Practice run. Simulated runs stay off the leaderboards.</p><div class="button-row">' +
        btn('start-sim', 'Start simulator', true) +
        '</div>'
      );
    const names = {
      block: 'Block found',
      empty: 'Empty block',
      slow: '45-minute gap',
      heat: 'Fee spike',
      purge: 'Mempool purge',
      bump: 'Fee bump',
      crumble: 'Replaced on board',
      difficulty: 'Bitcoin retarget',
      halving: 'Halving',
      linked: 'Linked pair',
      outage: 'Provider outage',
      gap: 'Sequence gap',
    };
    return (
      '<div class="sim-bar">SIMULATED PRACTICE</div><label class="settings-row"><span>Replay speed</span><input type="number" min=".05" max="1000" step="any" value="' +
      ctx.speed() +
      '" id="sim-speed"></label><p class="info-note">Speed changes the game and recording clocks together. Select an event to return to the board.</p><div class="sim-grid">' +
      Object.entries(names)
        .map(([id, label]) => btn('inject-' + id, label))
        .join('') +
      '</div>'
    );
  }
  function leaderboard(stamp) {
    const tags = tabs([
      ['daily', 'Daily block'],
      ['live', 'Live today'],
      ['epoch', 'Live epoch'],
    ]);
    ctx
      .leaders(tab)
      .then((data) => {
        if (stamp !== token || page !== 'leaderboard') return;
        const rows = data.entries,
          local = data.local;
        const scope = local
          ? 'On this device'
          : tab === 'epoch'
            ? 'Difficulty epoch ' + num(data.epoch)
            : data.day + ' UTC';
        body.innerHTML =
          tags +
          '<p class="info-note">' +
          esc(scope) +
          '</p>' +
          (rows.length
            ? rows
                .map(
                  (r, i) =>
                    '<div class="score-row"><span>' +
                    String(i + 1).padStart(2, '0') +
                    '</span><span class="alias">' +
                    esc(r.name) +
                    '<small>Level ' +
                    num(r.level) +
                    ' · ' +
                    num(r.rows) +
                    ' rows</small></span><b>' +
                    num(r.score) +
                    '</b></div>',
                )
                .join('')
            : '<div class="empty">' +
              icon('cup', 32) +
              '<h3>No runs posted yet</h3><p>Finish a ' +
              (tab === 'daily' ? 'Daily Block' : 'Live Mining') +
              ' run to put a score on this board.</p></div>');
      })
      .catch(() => {
        if (stamp === token) body.innerHTML = tags + '<p>Scores are unavailable right now.</p>';
      });
    return tags + '<p>Reading standings…</p>';
  }
  function draw() {
    const stamp = ++token;
    if (page === 'explanation') {
      name.textContent = explanation.title;
      if (explanation.block) {
        body.innerHTML = payoutReceipt(explanation.block, { open: true, explore: !ctx.simulating() });
        return;
      }
      body.innerHTML =
        (explanation.tag ? '<p class="info-note">' + esc(explanation.tag) + '</p>' : '') +
        '<p>' + esc(explanation.body) + '</p>' + (explanation.link ?? '');
      return;
    }
    name.textContent =
      {
        guide: 'Field guide',
        settings: 'Settings',
        stats: 'Network stats',
        results: 'Run results',
        leaderboard: 'Leaderboard',
        simulator: 'Feed simulator',
        switch: 'Change game mode',
      }[page] ?? '';
    body.innerHTML =
      page === 'guide'
        ? guide()
        : page === 'settings'
          ? settings()
          : page === 'stats'
            ? stats()
            : page === 'results'
              ? results()
              : page === 'leaderboard'
                ? leaderboard(stamp)
                : page === 'simulator'
                  ? simulator()
                  : '<p>Finish the current run to switch modes. Its score and discoveries will be saved.</p><div class="button-row">' +
                    btn('confirm-switch', 'Finish and switch', true) +
                    btn('cancel-switch', 'Keep playing') +
                    '</div>';
  }
  body.addEventListener('input', (e) => {
    const el = e.target,
      key = el.dataset.pref;
    if (key)
      ctx.preference(
        key,
        el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value,
      );
    if (el.id === 'sim-speed' && el.valueAsNumber > 0) ctx.setSpeed(el.valueAsNumber);
  });
  body.addEventListener('click', async (e) => {
    const el = e.target.closest('button');
    if (!el) return;
    if (el.dataset.tab) {
      tab = el.dataset.tab;
      draw();
      return;
    }
    const a = el.dataset.act;
    if (!a) return;
    if (a === 'simulator') return open('simulator');
    if (a === 'start-sim') {
      close(false);
      await ctx.startSim();
      return;
    }
    if (a.startsWith('inject-')) {
      close();
      ctx.inject(a.slice(7));
      return;
    }
    if (a === 'share') return ctx.share();
    if (a === 'ladder') return open('leaderboard', ctx.result()?.mode === 'live' ? 'live' : 'daily');
    if (a === 'again') {
      close(false);
      await ctx.start();
      return;
    }
    if (a === 'confirm-switch') {
      close(false);
      await ctx.switchMode();
      return;
    }
    if (a === 'cancel-switch') {
      close();
      return;
    }
  });
  return {
    open,
    close,
    explain(info) {
      explanation = info;
      open('explanation');
    },
    get current() {
      return page;
    },
    get visible() {
      return node.open;
    },
    refresh() {
      if (node.open) draw();
    },
  };
}
