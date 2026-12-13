import './style.css';
import { CONFIG, TIERS, shapeForTx } from './game/index.js';
import { RULESET } from './game/config.js';
import { Timeline, STEP_MS } from './timeline.js';
import { LiveFeed, request } from './live.js';
import { shell, modes } from './ui/shell.js';
import { icon, escapeHTML as esc } from './ui/icons.js';
import { num, rate, clockTime, shortTime, pieceInfo, payoutReceipt, topics, explorer } from './ui/content.js';
import { attractBoard, sampleTray } from './ui/preview.js';
import { ArcadeAudio } from './ui/audio.js';
import { bindControls } from './ui/input.js';
import { panels } from './ui/panels.js';
import { drawTileIcon, createBoard } from './graphics/board.js';
import { inject as injectEvent } from './simulator.js';
import { OnlineMatch } from './remote.js';
import { MAX_BATCH_INPUTS, PROGRESS_INTERVAL } from './remote-match.js';

const $ = (id) => document.getElementById(id);
$('app').innerHTML = shell();
const setText = (id, value) => {
  const el = $(id),
    text = String(value);
  if (el.textContent !== text) el.textContent = text;
};
const read = (k, fallback) => {
  try {
    return JSON.parse(localStorage.getItem('next-block.' + k)) ?? fallback;
  } catch {
    return fallback;
  }
};
const save = (k, value) => {
  try {
    localStorage.setItem('next-block.' + k, JSON.stringify(value));
  } catch {
    /* Storage is optional in private browsing. */
  }
};
const media = matchMedia('(prefers-reduced-motion: reduce)');
const prefs = {
  ghost: true,
  reduce: media.matches,
  muted: false,
  music: 18,
  effects: 62,
  dollars: false,
  name: 'Guest miner',
  ...read('settings', {}),
};
const discoveries = new Set(read('collection', []));
let counts = read('notices', {}),
  personal = read('scores', []);
const audio = new ArcadeAudio(prefs),
  preview = attractBoard();
let boardAPI,
  mode = 'live',
  requestedMode = 'live',
  run = null,
  latest = null,
  starting = false,
  sim = false,
  changing = false;
let practice = null,
  practiceLoad = null,
  daily = null,
  previewCards = [],
  previewSelected = 0,
  previewKey = '',
  trayKey = '';
let currentBanner = null,
  payoutAnimation = null,
  eventTimer,
  outageTimer,
  networkNotice = false,
  lastT = performance.now(),
  lag = 0;
const eventQueue = [];
let needHUD = true,
  lastHUD = 0,
  displayedRetargetCount = CONFIG.epochBlocks,
  simSpeed = 1,
  liveCursor = 0,
  announcedRound = '';
const day = () => new Date().toISOString().slice(0, 10);
const game = () => run?.timeline.game;
const phase = () => game()?.phase ?? 'ready';
const playing = () => phase() === 'playing';
const activeTape = () => run?.timeline.recording ?? (mode === 'daily' ? (daily ?? practice) : practice);
const onlinePage = document.querySelector('meta[name="next-block-remote"]')?.content;
const online = onlinePage ? new OnlineMatch(onlinePage, getPractice, onlineChange) : null;

function getPractice() {
  if (practice) return Promise.resolve(practice);
  if (!practiceLoad)
    practiceLoad = request('/data/practice.json')
      .then((p) => {
        practice = p;
        needHUD = true;
        return p;
      })
      .catch((err) => {
        practiceLoad = null;
        throw err;
      });
  return practiceLoad;
}
async function getDaily() {
  if (daily?.day === day()) return daily;
  const data = await request('/api/daily');
  daily = { ...data, day: day() };
  return daily;
}
function closeInspector() {
  if ($('inspector').hidden) return false;
  $('inspector').hidden = true;
  return true;
}
function pop({ title, tag, body, link }) {
  const el = $('inspector');
  el.innerHTML =
    '<button class="icon-button" aria-label="Close explanation">' +
    icon('close', 15) +
    '</button>' +
    (tag ? '<div class="micro">' + esc(tag) + '</div>' : '') +
    '<h3>' +
    esc(title) +
    '</h3><p>' +
    esc(body) +
    '</p>' +
    (link ?? '');
  el.hidden = false;
  el.querySelector('button').onclick = closeInspector;
}
function readDetails(info) {
  if (matchMedia('(max-width: 600px)').matches) panel.explain(info);
  else pop(info);
}
function toast(text) {
  if (text) showEvent({ type: 'status', title: 'Run update', detail: text });
}
function speak(text) {
  setText('announcement', text);
}
function source() {
  if (sim) return { mode: 'sim', provider: 'Feed simulator' };
  if (run?.fetchingTape) return { mode: 'connecting', provider: 'Loading recording' };
  if (mode !== 'live' || run?.fallback) {
    const tape = activeTape();
    return {
      mode: 'recorded',
      provider: tape?.source ?? 'Recorded session',
      updatedAt: (tape?.startTime ?? 0) * 1000,
    };
  }
  if (!navigator.onLine && !run)
    return {
      mode: 'recorded',
      provider: practice?.source ?? 'Recorded session',
      updatedAt: (practice?.startTime ?? 0) * 1000,
    };
  if (!live.connected && (live.source || networkNotice))
    return networkNotice && !run
      ? {
          mode: 'recorded',
          provider: practice?.source ?? 'Recorded session',
          updatedAt: (practice?.startTime ?? 0) * 1000,
        }
      : { mode: 'connecting', provider: 'Reconnecting' };
  return live.source ?? { mode: 'connecting', provider: 'Connecting' };
}
function network() {
  if (game()) return game().network;
  if (mode === 'live' && live.stats?.tipHeight != null && source().mode !== 'recorded') return live.stats;
  return activeTape()?.snapshot ?? live.stats ?? {};
}
function age() {
  if (game()) return game().blockAge;
  const n = network(),
    s = source();
  if (!Number.isFinite(n.tipSeenAt)) return null;
  const t = mode === 'live' && s.mode !== 'recorded' ? Date.now() / 1000 : activeTape()?.startTime;
  return Number.isFinite(t) ? Math.max(0, t - n.tipSeenAt) : null;
}
function explain(topic) {
  const g = game(),
    n = network();
  if (topic === 'score' && g?.blocks.length) {
    blockDetails(g.blocks.at(-1));
    return;
  }
  if (topic === 'source') {
    const s = source(),
      recorded = s.mode === 'recorded';
    const updated = recorded ? s.updatedAt : live.receivedAt;
    const when = updated
      ? new Date(updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
      : null;
    const label =
      s.mode === 'sim'
        ? 'Feed simulator'
        : recorded
          ? 'Recorded data'
          : s.stale
            ? 'Reconnecting'
            : s.mode === 'connecting'
              ? 'Connecting'
              : 'Live data';
    const ageText = updated ? ' Data age is ' + clockTime((Date.now() - updated) / 1000) + '.' : '';
    readDetails({
      title: label,
      tag: s.provider,
      body: recorded
        ? 'This run uses a real mainnet capture from ' +
          (when ?? 'the bundled recording') +
          '. Its clock and transactions follow the recording.' +
          ageText
        : s.mode === 'sim'
          ? 'Events in this Practice run can be injected from the simulator. Scores stay on this device.'
          : 'The relay shares one upstream feed across players. Last observation ' +
            (when ?? 'pending') +
            '.' +
            ageText,
    });
    return;
  }
  const note = topics[topic];
  if (!note) return;
  let body = note[1];
  if (topic === 'difficulty' && g?.pace.lastAverageMs != null) {
    body += ' Your last average was ' + (g.pace.lastAverageMs / 1000).toFixed(1) +
      ' seconds per piece. Your current difficulty is ' + (g.pace.percent / 100).toFixed(2) + '×.';
  }
  if (
    topic.startsWith('tier') &&
    (g?.emptyMarket || !n.feeHistogram?.length || n.mempool?.vsize < 1000000)
  )
    body =
      'This feed uses relative fee ranks in the transaction buffer. ' +
      TIERS[Number(topic.at(-1))].name +
      ' earns ' +
      TIERS[Number(topic.at(-1))].points +
      ' points per cleared cell.';
  readDetails({ title: note[0], body, link: topic === 'height' && !sim ? explorer('block', n.tipHash) : '' });
}
function blockDetails(b) {
  panel.explain({ title: 'Block payout', block: b });
}
function showPayout(b) {
  const slip = $('last-payout');
  slip.innerHTML = payoutReceipt(b, { open: !!slip.querySelector('details[open]'), explore: !sim });
  slip.hidden = false;
  payoutAnimation = { start: performance.now(), points: b.payoutPoints, sats: b.bankedSats };
  $('play').classList.add('paying');
}
function resetPayout() {
  payoutAnimation = null;
  $('play').classList.remove('paying');
  $('last-payout').hidden = true;
  $('last-payout').replaceChildren();
}
function renderWallet(g, now) {
  let balance = g?.score ?? 0;
  let pending = g?.pendingSats ?? 0;
  if (payoutAnimation) {
    const progress = Math.max(0, (now - payoutAnimation.start - 280) / 1500);
    if (progress >= 1 || prefs.reduce || media.matches) {
      payoutAnimation = null;
      $('play').classList.remove('paying');
    } else {
      const remaining = (1 - progress) ** 2;
      balance -= Math.round(payoutAnimation.points * remaining);
      pending += Math.round(payoutAnimation.sats * remaining);
    }
  }
  setText('score', num(balance));
  setText('fees', num(pending));
  const usd = network().usd;
  setText('usd', prefs.dollars && Number.isFinite(usd) ? '≈ $' + (pending * usd / 1e8).toFixed(2) : '');
}
const noticePriority = { block: 3, paceRetarget: 2, status: 1 };
function showEvent(e) {
  const priority = noticePriority[e.type] ?? 0;
  if (e.type !== 'block' && currentBanner && priority <= (noticePriority[currentBanner.type] ?? 0)) {
    if (e.type === 'status' && e.detail === currentBanner.detail) return;
    const index = eventQueue.findIndex((queued) => (noticePriority[queued.type] ?? 0) < priority);
    eventQueue.splice(index < 0 ? eventQueue.length : index, 0, e);
    if (eventQueue.length > 12) eventQueue.pop();
    return;
  }
  if (currentBanner?.type === 'paceRetarget') eventQueue.unshift(currentBanner);
  currentBanner = e;
  const el = $('block-event');
  let title = e.title,
    text = e.detail ?? '',
    line = '';
  if (e.type === 'block') {
    title = e.empty ? 'Empty block mined' : 'Block mined';
    text = e.payoutPoints ? '+' + num(e.payoutPoints) + ' wallet pts' : 'No payout this block';
    line = 'Block ' + num(e.height) + ' · ' + num(e.bankedSats) + ' sats banked';
    el.onclick = () => blockDetails(e);
  } else if (e.type === 'paceRetarget') {
    el.onclick = () => explain('difficulty');
  } else {
    el.onclick = () =>
      readDetails({ title: e.title, body: e.detail || 'Open the field guide to learn about this event.' });
  }
  el.innerHTML =
    '<b>' +
    esc(title) +
    '</b>' +
    (text ? '<span>' + esc(text) + '</span>' : '');
  const announcement = [title, text, line].filter(Boolean).join(' · ');
  el.dataset.kind = e.type;
  el.setAttribute('aria-label', announcement);
  el.hidden = false;
  speak(announcement);
  clearTimeout(eventTimer);
  eventTimer = setTimeout(
    () => {
      el.hidden = true;
      currentBanner = null;
      if (eventQueue.length) showEvent(eventQueue.shift());
    },
    e.type === 'block' ? 8000 : priority >= 2 ? 4500 : e.type === 'status' ? 3100 : 2200,
  );
}
function drain() {
  const g = game();
  if (!g) return;
  const events = g.drainEvents();
  if (events.length) needHUD = true;
  let changed = false,
    countsChanged = false;
  for (const e of events) {
    boardAPI?.effect(e);
    audio.event(e);
    if (e.type === 'block') showPayout(e);
    if (e.type === 'discover') {
      if (!sim) {
        discoveries.add(e.name);
        changed = true;
      }
    } else if (e.type === 'over') {
      audio.configure(false);
      if (run.mode === 'remote') reportOnline();
      else finishRun();
      continue;
    } else if (e.type === 'source' && sim && e.provider === 'Simulated outage')
      toast('Provider outage · recorded fallback is active.');
    if (e.type === 'evict' || e.type === 'feeBump') {
      const sel = $('tray').querySelector('[data-slot="' + e.slot + '"]');
      if (sel) {
        sel.classList.remove('bump', 'evict');
        requestAnimationFrame(() => sel.classList.add(e.type === 'feeBump' ? 'bump' : 'evict'));
      }
      if (e.type === 'evict' && e.reason === 'age')
        speak('Transaction dropped from the mempool after eight passes.');
    }
    if (e.title && e.type !== 'over') {
      showEvent(e);
      countsChanged = true;
    }
  }
  if (changed) save('collection', [...discoveries]);
  if (countsChanged && !sim) {
    counts = { ...g.noticeCounts };
    save('notices', counts);
  }
}
function phaseUI() {
  const state = phase(),
    p = $('primary');
  const remote = mode === 'remote';
  const round = online?.view?.stage === 'playing';
  p.hidden = remote && (!round || !online.connected || phase() === 'over');
  $('primary-key').hidden = remote;
  $('mode').disabled = remote && !!(online.room || online.pending);
  $('opponent-readout').hidden = !remote || !['playing', 'finished'].includes(online.view?.stage);
  if (!remote) $('remote-overlay').hidden = true;
  p.disabled = starting;
  document.body.dataset.phase = state;
  if (remote) {
    $('board-overlay').hidden = true;
    setText('well-state', state === 'ready' ? 'Preview' : state === 'over' ? 'Complete' : '');
    setText('primary-text', 'Forfeit match');
    if (!p.hidden && p.dataset.glyph !== 'flag') {
      $('primary-icon').innerHTML = icon('close', 15);
      p.dataset.glyph = 'flag';
    }
    renderOnline();
    return;
  }
  const label = starting
    ? 'Connecting…'
    : state === 'playing'
      ? 'Pause run'
      : state === 'paused'
        ? 'Resume run'
        : state === 'over'
          ? 'Play again'
          : modes[mode].action;
  setText('primary-text', label);
  const glyph = state === 'playing' ? 'pause' : 'play';
  if (p.dataset.glyph !== glyph) {
    $('primary-icon').innerHTML = icon(glyph, 15);
    p.dataset.glyph = glyph;
  }
  const show = $('board-overlay');
  if (state === 'paused') {
    if (show.dataset.kind !== 'paused') {
      show.dataset.kind = 'paused';
      show.innerHTML =
        '<strong>Paused</strong><p>' +
        (mode === 'live' && !run.fallback
          ? 'Network events will apply when you resume.'
          : 'Your recording will resume here.') +
        '</p><button class="primary" data-overlay="resume">' +
        icon('play', 14) +
        ' Resume</button><button class="subtle" data-overlay="finish">Finish run</button>';
    }
    show.hidden = false;
  } else if (state === 'over') {
    if (show.dataset.kind !== 'over') {
      show.dataset.kind = 'over';
      show.innerHTML =
        '<strong>Run complete</strong><button class="primary" data-overlay="results">View results</button>';
    }
    show.hidden = false;
  } else {
    show.hidden = true;
    show.dataset.kind = '';
  }
  setText(
    'well-state',
    sim
      ? 'Simulator'
      : state === 'ready'
        ? 'Preview'
        : mode === 'daily' && run
          ? 'Daily · ' + shortTime(Math.max(0, (activeTape().durationMs - run.timeline.tapeTime) / 1000))
          : state === 'paused'
            ? 'Paused'
            : state === 'over'
              ? 'Complete'
              : '',
  );
}
function renderOnline() {
  const view = online.view, opponent = view?.stats[1 - view.seat];
  const round = view?.stage === 'playing';
  const wait = round && online.clock ? Math.ceil((online.clock.start - performance.now()) / 1000) : 0;
  const inPlay = round && online.connected && wait <= 0 && phase() !== 'over';
  const final = view?.stage === 'finished';
  const mine = view?.stats[view.seat];
  const won = final && view.result.winner === view.seat;
  const lost = final && view.result.winner === 1 - view.seat;
  const overlay = $('remote-overlay');
  overlay.hidden = inPlay;
  overlay.dataset.result = won ? 'win' : lost ? 'loss' : '';
  if (opponent) {
    setText('opponent-score', num(opponent.score));
    setText('opponent-level', String(opponent.level).padStart(2, '0'));
  }
  if (inPlay) return;

  let title = '2-player online', detail = '';
  if (final) {
    title = won ? 'WINNER' : lost ? 'YOU LOST' : view.result.reason === 'interrupted' ? 'Match ended' : 'Draw';
    if (view.result.reason === 'top-out') detail = won ? 'Your opponent topped out.' : 'Your stack reached the top.';
    else if (view.result.reason === 'disconnect') detail = won ? 'Your opponent disconnected.' : 'You disconnected.';
    else if (view.result.reason === 'forfeit') detail = won ? 'Your opponent forfeited.' : 'You forfeited.';
    else if (view.result.reason === 'score') detail = 'The recording ended. The higher score wins.';
    else if (view.result.reason === 'interrupted') detail = 'The connection was interrupted.';
    else detail = 'You finished with the same score.';
    if (online.bothHere && !online.host) detail += ' The host can start a rematch.';
  } else if (online.pending) detail = online.room ? 'Connecting to the room…' : 'Opening the match…';
  else if (online.error) detail = online.error;
  else if (round) {
    title = wait > 0 ? 'Starting in ' + wait : 'Finishing match';
    detail = wait > 0 ? 'Get ready to play.' : 'Waiting for the shared result.';
  } else if (view?.stage === 'lobby') {
    detail = online.bothHere
      ? online.host ? 'Your opponent is ready.' : 'Waiting for the host to start.'
      : online.host ? 'Send your invite link and wait for a friend to join.' : 'Waiting for the host to connect.';
  } else if (!online.room) detail = online.invitation ? 'You were invited to a match.' : 'Create a private room and send the invite link to a friend.';
  setText('remote-title', title);
  setText('remote-status', detail);
  $('remote-result').hidden = !final;
  if (final) setText('remote-result', num(mine.score) + ' pts (you) · ' + num(opponent.score) + ' pts (opponent)');
  const invite = view?.stage === 'lobby' && online.host && online.connected;
  $('remote-invite').hidden = !invite;
  if (invite && $('remote-link').value !== online.inviteURL) {
    $('remote-link').value = online.inviteURL;
    setText('remote-copy', 'Copy link');
  }
  const action = $('remote-action');
  const hostAction = online.host && ['lobby', 'finished'].includes(view?.stage) && online.connected;
  action.hidden = !hostAction && !!online.room;
  action.disabled = online.pending || (hostAction && !online.bothHere);
  setText('remote-action', final ? 'Rematch' : hostAction ? 'Start match' : online.invitation ? 'Join match' : 'Create match');
  $('remote-exit').hidden = round && online.connected;
}
function onlineChange() {
  if (mode !== 'remote') return;
  const view = online.view;
  if (view?.stage === 'playing' && run?.descriptor.onlineRound !== view.round) {
    panel.close(false);
    changeTo({ mode: 'remote', recording: practice, seed: view.seed, onlineRound: view.round }, false);
  }
  const resultId = online.room + ':' + view?.round;
  if (view?.stage === 'finished' && announcedRound !== resultId) {
    announcedRound = resultId;
    if (run) {
      run.closed = true;
      game().finish(view.result.reason);
      payoutAnimation = null;
      $('play').classList.remove('paying');
      drain();
    }
    panel.close(false);
    phaseUI();
    $('remote-title').focus({ preventScroll: true });
  }
  needHUD = true;
  phaseUI();
}
function reportOnline() {
  if (!run || run.mode !== 'remote' || online.view?.stage !== 'playing' || performance.now() < online.clock.start) return;
  const inputs = run.journal.slice(0, MAX_BATCH_INPUTS);
  const tick = run.journal.length > inputs.length ? inputs.at(-1)[0] : run.timeline.tick;
  if (online.send({ type: 'progress', round: online.view.round, tick, inputs })) run.journal.splice(0, inputs.length);
}
function renderTray(cards, selected) {
  const key = cards
    .map((c) => (c ? [c.tx.txid, c.rate, c.tier, c.linked?.tx?.txid, c.tx.flags].join(':') : 'empty'))
    .join('|');
  if (key !== trayKey) {
    trayKey = key;
    $('tray').innerHTML = Array.from({ length: 3 }, (_, i) => {
      const c = cards[i];
      if (!c)
        return '<button class="slot" disabled><span class="slot-title">Waiting for a transaction</span></button>';
      const t = TIERS[c.tier];
      return (
        '<button class="slot" data-slot="' +
        i +
        '" aria-pressed="false" aria-label="Slot ' +
        (i + 1) +
        ', ' +
        esc(t.name) +
        ', ' +
        rate(c.rate) +
        ' sats per virtual byte"><canvas aria-hidden="true"></canvas><span class="slot-info"><span class="slot-title">' +
        esc(t.name) +
        '<i class="next-sign"></i></span><span class="slot-numbers"><span>' +
        rate(c.rate) +
        ' sat/vB</span><span class="size">' +
        num(c.tx.vsize) +
        ' vB</span></span></span><kbd>' +
        (i + 1) +
        '</kbd></button>'
      );
    }).join('');
    cards.forEach((c, i) => {
      const tile = $('tray').querySelector('[data-slot="' + i + '"] canvas');
      if (tile && c) drawTileIcon(tile, c.shape, c.tier, { flags: c.tx.flags });
    });
  }
  for (const slot of $('tray').querySelectorAll('[data-slot]')) {
    const i = Number(slot.dataset.slot),
      on = i === selected;
    if (slot.getAttribute('aria-pressed') !== String(on)) slot.setAttribute('aria-pressed', String(on));
    const link = cards[i]?.linked;
    const sign = slot.querySelector('.next-sign'),
      label = link ? 'PAIR' : on ? 'NEXT' : '';
    if (sign.textContent !== label) sign.textContent = label;
  }
}
function previewTray() {
  const s = source(),
    useLive = mode === 'live' && s.mode !== 'recorded' && live.txs.size > 2;
  const tape = activeTape(),
    net = useLive ? live.stats : tape?.snapshot;
  const key = [
    mode,
    useLive,
    net?.tipHash,
    Math.min(4, useLive ? live.txs.size : (tape?.txs?.length ?? 0)),
    !!net?.feeHistogram?.length,
  ].join(':');
  if (net && key !== previewKey) {
    previewKey = key;
    const txs = useLive ? [...live.txs.values()] : (tape?.txs ?? []);
    previewCards = sampleTray(txs, net);
    previewSelected = previewCards.reduce(
      (best, c, i) => (c.rate > (previewCards[best]?.rate ?? -1) ? i : best),
      0,
    );
  }
  return previewCards;
}
function renderHUD() {
  phaseUI();
  const g = game(),
    s = source(),
    n = network(),
    badge = $('source');
  const status =
    s.mode === 'sim'
      ? 'SIMULATOR'
      : s.mode === 'recorded'
        ? 'RECORDED DATA'
        : s.mode === 'connecting'
          ? 'CONNECTING'
          : s.stale
            ? 'RECONNECTING'
            : s.mode === 'live'
              ? 'LIVE · ' + s.provider
              : 'LIVE · BACKUP';
  setText(
    'small-source',
    s.mode === 'sim'
      ? 'SIM'
      : s.mode === 'recorded'
        ? 'REPLAY'
        : s.mode === 'connecting' || s.stale
          ? 'SYNC'
          : 'LIVE',
  );
  badge.setAttribute('aria-label', status);
  setText('source-text', status);
  badge.className =
    'feed-badge ' +
    (s.mode === 'recorded' || s.mode === 'sim'
      ? 'recorded'
      : ['live', 'degraded'].includes(s.mode) && !s.stale
        ? 'live'
        : '');
  setText('height', num(n.tipHeight));
  setText('age', clockTime(age()));
  setText(
    'mempool',
    Number.isFinite(n.mempool?.vsize) ? (n.mempool.vsize / 1e6).toFixed(1) + ' MvB' : '—',
  );
  setText('rate', Number.isFinite(n.fastestFee) ? rate(n.fastestFee) + ' sat/vB' : '—');
  renderWallet(g, performance.now());
  const result = mode === 'remote' && online.view?.stage === 'finished' ? online.view.stats[online.view.seat] : null;
  if (result) setText('score', num(result.score));
  setText('level', String(result?.level ?? g?.level ?? 1).padStart(2, '0'));
  setText('rows', String(g?.rows ?? 0).padStart(2, '0'));
  setText('pace-value', ((g?.pace.percent ?? 100) / 100).toFixed(2) + '×');
  const a = g?.active;
  if (a)
    setText(
      'board-description',
      TIERS[a.tier].name +
        ' ' +
        a.name +
        ', column ' +
        (a.x + 1) +
        ', row ' +
        Math.max(0, a.y - 1) +
        '. Landing row ' +
        (g.ghostY - 1) +
        '.',
    );
  else if (!g) setText('board-description', 'Preview. Start a run for an empty board.');
  const pct = Math.min(100, (g?.templateRows ?? 0) * 5) + '%';
  setText('fill', pct);
  $('meter-fill').style.width = pct;
  $('sq-fill').style.height = pct;
  const cards = g?.tray ?? previewTray();
  renderTray(cards, g?.selected ?? previewSelected);
}
function setMode(next) {
  if (!modes[next] || (next === 'remote' && !online)) return;
  if (mode === 'remote' && next !== 'remote') online.leave();
  mode = next;
  document.body.dataset.mode = next;
  requestedMode = next;
  $('mode').value = next;
  $('mode-title').innerHTML = modes[next].title.map((t) => '<span>' + t + '</span>').join('');
  setText('mode-description', modes[next].description);
  previewKey = '';
  trayKey = '';
  needHUD = true;
  renderHUD();
  if (next === 'daily')
    getDaily()
      .then(() => {
        previewKey = '';
        needHUD = true;
      })
      .catch(() => {});
  if (next === 'practice') getPractice().catch(() => {});
}
function input(name, arg) {
  if (mode === 'remote') {
    if (name === 'pause' || online.view?.stage !== 'playing' || !online.connected || performance.now() < online.clock.start)
      return;
    advance(performance.now());
  }
  const g = game();
  if (!g) {
    if (name === 'select' && previewCards[arg]) {
      previewSelected = arg;
      needHUD = true;
    }
    return;
  }
  if (g.phase === 'over') return;
  if (name === 'swap' && g.swapUsed) {
    toast('Swap already used for this piece.');
    return;
  }
  const before = g.phase;
  const ok = run.timeline.input(name, arg);
  if (ok && (run.id || run.mode === 'remote'))
    run.journal.push(arg === undefined ? [run.timeline.tick, name] : [run.timeline.tick, name, arg]);
  if (before !== g.phase) audio.configure(g.phase === 'playing');
  drain();
  needHUD = true;
  phaseUI();
}
function togglePause() {
  if (!game() || mode === 'remote') return;
  input('pause');
  if (playing()) $('board').focus({ preventScroll: true });
}
function inspectPiece(piece) {
  if (!piece) return false;
  const info = pieceInfo(piece);
  if (sim) info.link = '';
  pop(info);
  return true;
}
function card(i) {
  return inspectPiece((game()?.tray ?? previewCards)[i]);
}
function inspectCell(x, y) {
  const g = game(),
    a = g?.active;
  if (a?.shape.some(([dx, dy]) => a.x + dx === x && a.y + dy === y)) return inspectPiece(a);
  const cell = g?.board[y]?.[x];
  if (!cell) return false;
  if (cell.tx) return inspectPiece({ ...cell, ...shapeForTx(cell.tx), tx: cell.tx });
  pop({
    title: 'Backlog row',
    body: 'A long wait between Bitcoin blocks pushed this row up. Complete it for points or let the next mined block clear it.',
  });
  return true;
}
function advance(now) {
  const elapsed = Math.max(0, now - lastT);
  lastT = now;
  const g = game();
  if (!g || g.phase === 'over') return;
  if (run.mode === 'remote') {
    if (!online.connected || online.view?.stage !== 'playing') return;
    const tick = Math.floor((now - online.clock.start) / STEP_MS);
    while (run.timeline.tick < tick && g.phase !== 'over') run.timeline.step();
    drain();
    return;
  }
  if (g.phase === 'paused' && g.effectiveMode !== 'live') {
    lag = 0;
    return;
  }
  lag += g.phase === 'paused' ? Math.min(elapsed, 7200000) : Math.min(elapsed, 360);
  const steps = Math.floor(lag / STEP_MS);
  lag -= steps * STEP_MS;
  for (let i = 0; i < steps && g.phase !== 'over'; i++) run.timeline.step();
  drain();
}
function frame(now) {
  advance(now);
  const g = game();
  const remaining = g?.gameBlocksToRetarget ?? CONFIG.epochBlocks;
  if (remaining !== displayedRetargetCount) {
    setText('retarget-count', num(remaining));
    if (remaining <= 1 || displayedRetargetCount <= 1) {
      setText('retarget-unit', remaining === 0 ? '· next lock' : remaining === 1 ? 'block' : 'blocks');
      $('retarget-suffix').hidden = remaining === 0;
    }
    displayedRetargetCount = remaining;
  }
  if (needHUD || now - lastHUD > 500) {
    needHUD = false;
    lastHUD = now;
    renderHUD();
  } else if (payoutAnimation) renderWallet(g, now);
  boardAPI?.render(g ?? preview, now);
  requestAnimationFrame(frame);
}
function netEvent(e) {
  if (!run || run.mode !== 'live' || !run.acceptLive || phase() === 'over' || e.seq <= liveCursor) return;
  if (e.seq !== liveCursor + 1) {
    run.id = null;
    toast('Feed resynced · this run will be saved on this device.');
  }
  liveCursor = e.seq;
  advance(performance.now());
  if (phase() === 'over') return;
  if (run.id) run.journal.push([run.timeline.tick, 'net', e.seq]);
  game().feed(e);
  drain();
  if (e.type === 'source' && e.mode === 'recorded') startFallback();
}
async function startFallback() {
  const current = run;
  if (
    !current ||
    current.fallback ||
    current.fetchingTape ||
    current.mode !== 'live' ||
    phase() === 'over'
  )
    return;
  current.acceptLive = false;
  current.id = null;
  current.fetchingTape = true;
  let tape;
  try {
    tape = await getPractice();
  } catch {
    // A first visit can lose connectivity before the recording has been cached.
    current.fetchingTape = false;
    if (current === run && phase() !== 'over') {
      toast('Using buffered transactions while the recording loads.');
      setTimeout(() => {
        if (current === run) startFallback();
      }, 5000);
    }
    return;
  }
  current.fetchingTape = false;
  current.fallback = true;
  if (current !== run || phase() === 'over') return;
  const g = game();
  g.feed({ type: 'source', mode: 'recorded', provider: tape.source });
  const shift = g.now - tape.startTime;
  const adjust = (e) => {
    const out = { ...e };
    for (const k of ['tipSeenAt', 'seenAt', 'tipTimestamp', 'timestamp'])
      if (Number.isFinite(out[k])) out[k] += shift;
    return out;
  };
  // Preserve the player's stack as the data clock crosses from live time into the recording.
  g.feed({
    ...adjust(tape.snapshot),
    type: 'snapshot',
    txs: tape.txs,
    source: { mode: 'recorded', provider: tape.source },
  });
  current.timeline.mode = 'practice';
  current.timeline.recording = {
    ...tape,
    events: tape.events.map((x) => ({ ...x, event: adjust(x.event) })),
  };
  current.timeline.tapeTime = 0;
  current.timeline.tapeIndex = 0;
  setMode('practice');
  drain();
  toast('Live feed offline · continuing in recorded Practice.');
}
const live = new LiveFeed((kind, e) => {
  if (kind === 'disconnect') {
    if (!outageTimer)
      outageTimer = setTimeout(() => {
        outageTimer = null;
        networkNotice = true;
        needHUD = true;
        startFallback().catch(() => toast('Waiting for recorded data.'));
      }, 30000);
  } else if (kind !== 'open') {
    clearTimeout(outageTimer);
    outageTimer = null;
    networkNotice = false;
    if (kind === 'event') netEvent(e);
    if (kind === 'gap' && run?.acceptLive && phase() !== 'over') {
      run.id = null;
      toast('Feed sequence interrupted · refreshing the snapshot.');
    }
    if (kind === 'hello' && run?.acceptLive && e.sequence !== liveCursor && phase() !== 'over') {
      run.id = null;
      liveCursor = e.sequence;
      game().feed({ ...e.snapshot, type: 'snapshot', txs: e.txs, source: e.source });
      drain();
      if (e.source.mode === 'recorded') startFallback().catch(() => {});
    }
  }
  needHUD = true;
});
async function start(nextMode = mode, { simulator = false } = {}) {
  if (starting) return;
  if (nextMode === 'remote') {
    audio.unlock();
    if (online.room) online.startRound();
    else await online.enter();
    return;
  }
  starting = true;
  closeInspector();
  phaseUI();
  audio.unlock();
  const previous = run;
  let d;
  try {
    if (nextMode === 'practice') {
      const recording = await getPractice();
      d = { mode: 'practice', recording, seed: crypto.getRandomValues(new Uint32Array(1))[0] };
    } else if (nextMode === 'daily') {
      try {
        d = await request('/api/runs', { mode: 'daily' });
      } catch {
        const recording = await getDaily();
        d = { mode: 'daily', recording, seed: recording.seed };
        toast('Daily Block is playable. Scores will be saved on this device.');
      }
    } else {
      try {
        d = await request('/api/runs', { mode: 'live' });
      } catch {
        const recording = await getPractice();
        d = { mode: 'practice', recording, seed: recording.seed };
        toast('Live feed unavailable · starting recorded Practice.');
      }
    }
    changeTo(d, simulator);
  } catch (error) {
    run = previous;
    toast('Could not start ' + modes[nextMode].label + '. ' + error.message);
  } finally {
    starting = false;
    needHUD = true;
    phaseUI();
  }
}
function changeTo(d, simulator) {
  resetPayout();
  currentBanner = null;
  eventQueue.length = 0;
  clearTimeout(eventTimer);
  $('block-event').hidden = true;
  closeInspector();
  sim = simulator;
  simSpeed = 1;
  const timeline = new Timeline(d, { knownEntries: discoveries, noticeCounts: counts });
  run = {
    id: d.ruleset === RULESET ? d.id : null,
    mode: d.mode,
    descriptor: d,
    timeline,
    journal: [],
    closed: false,
    acceptLive: d.mode === 'live',
    fallback: false,
  };
  liveCursor = d.sequence ?? 0;
  lag = 0;
  lastT = performance.now();
  if (d.mode === 'live') for (const e of live.history) if (e.seq > liveCursor) netEvent(e);
  setMode(d.mode);
  drain();
  if (d.id && !run.id) toast('This relay uses earlier scoring. Your wallet will be saved on this device.');
  audio.configure(playing());
  $('board').focus({ preventScroll: true });
}
async function finishRun() {
  const current = run;
  if (!current || current.closed) return;
  current.closed = true;
  const summary = current.timeline.game.results(),
    mode = summary.mode,
    res = { summary, mode, day: current.descriptor.day ?? day(), rankText: '' };
  latest = res;
  const local = {
    name: prefs.name || 'Guest miner',
    mode,
    day: res.day,
    score: summary.score,
    level: summary.level,
    rows: summary.rows,
    epoch: Math.floor((current.descriptor.snapshot?.tipHeight ?? 0) / 2016),
  };
  if (!sim && !current.fallback) {
    personal = [local, ...personal].slice(0, 120);
    save('scores', personal);
  }
  res.rankText = current.id
    ? 'Validating replay…'
    : sim
      ? 'Simulator run · unranked.'
      : mode === 'practice' || current.fallback
        ? 'Practice run · unranked.'
        : 'Saved on this device.';
  if (!changing) panel.open('results');
  if (current.id) {
    const end = summary.reason === 'retired' ? 'retired' : 'complete';
    try {
      const receipt = await request('/api/runs/' + current.id + '/result', {
        ticks: current.timeline.tick,
        journal: current.journal,
        end,
        name: prefs.name,
      });
      res.rankText =
        'Replay verified · ranked #' +
        receipt.rank +
        ' for ' +
        (mode === 'daily' ? 'Daily Block.' : 'Live today.');
    } catch (err) {
      res.rankText = 'Saved on this device. ' + err.message;
    }
    if (latest === res && panel.current === 'results') setText('rank-status', res.rankText);
  }
}
function retire() {
  if (game() && phase() !== 'over') {
    game().finish('retired');
    drain();
    phaseUI();
  }
}
function preference(key, value) {
  prefs[key] = value;
  save('settings', prefs);
  applyPrefs();
}
function applyPrefs() {
  boardAPI?.setOptions({ ghost: prefs.ghost, reducedMotion: prefs.reduce });
  document.body.classList.toggle('reduce', prefs.reduce);
  $('sound').innerHTML = icon(prefs.muted ? 'mute' : 'volume', 20);
  $('sound').setAttribute('aria-label', prefs.muted ? 'Unmute sound' : 'Mute sound');
  audio.configure(playing());
  needHUD = true;
}
function clearRun() {
  resetPayout();
  run = null;
  sim = false;
  simSpeed = 1;
  currentBanner = null;
  eventQueue.length = 0;
  clearTimeout(eventTimer);
  $('block-event').hidden = true;
  audio.configure(false);
  previewKey = '';
}
const panel = panels({
  prefs,
  game,
  network,
  age,
  pause: togglePause,
  closeInspector,
  focusBoard: () => $('board').focus({ preventScroll: true }),
  collection: () => discoveries,
  preference,
  backend: () => boardAPI?.backend ?? 'Initializing',
  result: () => latest,
  start: () => start(),
  online: () => mode === 'remote',
  simulating: () => sim,
  speed: () => simSpeed,
  setSpeed: (value) => {
    simSpeed = Math.max(0.05, Math.min(1000, value));
    if (sim && run) run.timeline.tapeSpeed = simSpeed;
  },
  startSim: async () => {
    if (mode === 'remote') return;
    changing = true;
    retire();
    changing = false;
    await start('practice', { simulator: true });
    if (sim) {
      toast('Simulator active · choose a feed event.');
      panel.open('simulator');
    }
  },
  inject: (kind) => {
    if (!sim || !game()) return;
    if (phase() === 'paused') togglePause();
    const msg = injectEvent(game(), kind);
    drain();
    if (msg) toast(msg);
  },
  switchMode: () => {
    const next = requestedMode;
    changing = true;
    retire();
    changing = false;
    clearRun();
    setMode(next);
  },
  leaders: async (scope) => {
    try {
      return await request('/api/leaderboard?scope=' + scope);
    } catch {
      return {
        local: true,
        entries: personal
          .filter((s) =>
            scope === 'epoch'
              ? s.mode === 'live' && s.epoch === Math.floor((network().tipHeight ?? 0) / 2016)
              : s.mode === scope && s.day === day(),
          )
          .sort((a, b) => b.score - a.score),
      };
    }
  },
  share: async () => {
    if (!latest) return;
    const r = latest.summary,
      b = r.blocks.at(-1),
      end = run?.descriptor.recording?.provenance?.blockHeight;
    const text =
      'Next Block · ' +
      (latest.mode === 'daily'
        ? 'Daily block ' + latest.day
        : latest.mode === 'practice'
          ? 'Practice'
          : 'Live mining') +
      ((b?.height ?? end) ? ' · #' + num(b?.height ?? end) : '') +
      ' · ' +
      num(r.score) +
      ' pts · ' +
      Math.round(r.fill * 100) +
      '% full';
    try {
      if (navigator.share) await navigator.share({ title: 'Next Block', text });
      else {
        await navigator.clipboard.writeText(text);
        toast('Result copied.');
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        const status = $('rank-status');
        if (status) {
          status.textContent = text;
          const range = document.createRange();
          range.selectNodeContents(status);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }
      }
    }
  },
});
$('tiers').innerHTML = [...TIERS]
  .reverse()
  .map(
    (t) =>
      '<button class="tier-row" data-info="tier' +
      t.id +
      '"><i class="tier-mark" style="--tc:' +
      t.color +
      '">' +
      t.mark +
      '</i><span>' +
      esc(t.name) +
      '</span><span>' +
      t.points +
      '</span></button>',
  )
  .join('');
$('primary').onclick = () => {
  if (mode === 'remote') online.forfeit();
  else if (playing() || phase() === 'paused') togglePause();
  else start();
};
if (online) {
  $('mode').add(new Option(modes.remote.label, 'remote'));
  $('remote-action').onclick = () => start('remote');
  $('remote-exit').onclick = () => {
    clearRun();
    setMode('live');
    $('mode').focus();
  };
  $('remote-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(online.inviteURL);
      setText('remote-copy', 'Copied');
      speak('Invite link copied.');
    } catch {
      $('remote-link').select();
      speak('Invite link selected.');
    }
  };
  setInterval(() => {
    if (mode !== 'remote' || online.view?.stage !== 'playing' || !online.connected) return;
    advance(performance.now());
    reportOnline();
  }, PROGRESS_INTERVAL);
  if (online.invitation) {
    setMode('remote');
    if (online.canResume) online.enter();
  }
}
$('mode').onchange = (e) => {
  const next = e.target.value;
  if (run && phase() !== 'over') {
    requestedMode = next;
    e.target.value = mode;
    panel.open('switch');
  } else {
    clearRun();
    setMode(next);
  }
};
$('settings').onclick = () => panel.open('settings');
$('network-stats').onclick = () => panel.open('stats');
$('sound').onclick = () => {
  audio.unlock();
  preference('muted', !prefs.muted);
};
document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-page]');
  if (nav) {
    e.preventDefault();
    if (nav.dataset.page === 'play') {
      panel.close();
      closeInspector();
    } else panel.open(nav.dataset.page);
    return;
  }
  const info = e.target.closest('[data-info]');
  if (info) explain(info.dataset.info);
  const overlay = e.target.closest('[data-overlay]');
  if (overlay) {
    if (overlay.dataset.overlay === 'resume') togglePause();
    if (overlay.dataset.overlay === 'finish') retire();
    if (overlay.dataset.overlay === 'results') panel.open('results');
  }
});
bindControls({
  board: $('board'),
  tray: $('tray'),
  run: game,
  phase,
  modal: () => panel.visible,
  command: input,
  start: () => start(),
  pause: togglePause,
  inspect: () => inspectPiece(game()?.active) || card(game()?.selected ?? previewSelected),
  inspectCell,
  closeInspector,
  card,
  clearNotice: closeInspector,
});
applyPrefs();
live.connect();
renderHUD();
setTimeout(() => getPractice().catch(() => {}), 1200);
window.addEventListener('offline', () => {
  live.connected = false;
  live.onChange('disconnect');
});
window.addEventListener('resize', () => {
  trayKey = '';
  needHUD = true;
});
createBoard($('board'), { ghost: prefs.ghost, reducedMotion: prefs.reduce }).then((api) => {
  boardAPI = api;
  boardAPI.render(game() ?? preview);
});
requestAnimationFrame(frame);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const enableOffline = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (document.readyState === 'complete') enableOffline();
  else window.addEventListener('load', enableOffline, { once: true });
}
if (new URL(location.href).searchParams.has('sim')) panel.open('simulator');
