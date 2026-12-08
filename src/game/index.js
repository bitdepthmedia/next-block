import {
  CONFIG,
  TIERS,
  clamp,
  difficultySpeed,
  feeHeat,
  networkPatch,
  speedTarget,
  subsidySats,
} from './config.js';
import {
  TxPool,
  flagNames,
  rotateShape,
  seededRandom,
  shapeForTx,
  tierClassifier,
} from './transactions.js';
import { DailyDealer } from './daily-dealer.js';

export { CONFIG, TIERS, FIELD_GUIDE, feeHeat, speedTarget, subsidySats } from './config.js';
export {
  flagNames,
  rotateShape,
  seededRandom,
  shapeForTx,
  sizeForVsize,
  tierClassifier,
} from './transactions.js';

const HEIGHT = CONFIG.visibleRows + CONFIG.hiddenRows;
const emptyRow = () => Array(CONFIG.columns).fill(null);
const emptyBoard = () => Array.from({ length: HEIGHT }, emptyRow);
const format = (number) => Number(number).toLocaleString('en-US');
const hasSlot = (slot) => Number.isInteger(slot) && slot >= 0 && slot < CONFIG.traySize;

export class Game {
  constructor({
    mode = 'live',
    seed = 1,
    snapshot = {},
    txs = [],
    now = snapshot.tipSeenAt ?? 0,
    knownEntries = [],
    noticeCounts = {},
    dailyTape,
  } = {}) {
    this.mode = mode;
    this.phase = 'ready';
    this.seed = seed >>> 0;
    this.network = networkPatch({}, snapshot);
    this.source = snapshot.source || null;
    this.recordedDuringLive = mode === 'live' && this.source?.mode === 'recorded';
    this.pool = new TxPool(seededRandom(this.seed));
    this.dailyDealer = mode === 'daily' && dailyTape ? new DailyDealer(dailyTape, this.seed) : null;
    this.backlogRandom = seededRandom(this.seed ^ 0x9e3779b9);
    this.startTime = now;
    this.clockMs = 0;
    this.elapsedMs = 0;
    this.partialTick = 0;
    this.pauseDelta = 0;
    this.pausedFeed = [];
    this.board = emptyBoard();
    this.active = null;
    this.tray = Array(CONFIG.traySize).fill(null);
    this.selected = 0;
    this.manuallySelected = false;
    this.swapUsed = false;
    this.score = 0;
    this.rows = 0;
    this.fees = 0;
    this.bankedSats = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.templateRows = 0;
    this.intervalPoints = 0;
    this.blocks = [];
    this.blockHashes = new Set(snapshot.tipHash ? [snapshot.tipHash] : []);
    this.adjustedHeights = new Set();
    this.confirmedIds = new Set();
    this.placedVB = TIERS.map(() => 0);
    this.placedPieces = 0;
    this.pace = { percent: 100, elapsedMs: 0, pieces: 0, lastAverageMs: null };
    this.collection = new Set(knownEntries);
    this.newEntries = [];
    this.noticeCounts = { ...noticeCounts };
    this.events = [];
    this.freezeMs = 0;
    this.fallMs = 0;
    this.lockMs = 0;
    this.lockResets = 0;
    this.difficultyFactor = difficultySpeed(this.network.difficulty.previousChangePct);
    this.liveSpeed = speedTarget(this.network, this.blockAge);
    this.speedFrom = this.liveSpeed;
    this.speedTo = this.liveSpeed;
    this.speedElapsed = CONFIG.speedEaseMs;
    this.nextWorldCheck = 0;
    this.nextBacklogAt = this._firstBacklogTime();
    this.backlogSerial = 0;
    this.slowAnnounced = false;
    this.purging = false;
    this.spiking = false;
    this.emptyMarket = false;
    this.pool.add(txs, now);
  }

  get now() {
    return this.startTime + (this.clockMs + this.pauseDelta) / 1_000;
  }
  get blockAge() {
    return Math.max(0, this.now - (this.network.tipSeenAt ?? this.now));
  }
  get level() {
    return 1 + Math.floor(this.rows / CONFIG.rowsPerLevel);
  }
  get heat() {
    return feeHeat(this.network);
  }
  get confirmed() {
    return this.confirmedIds.size;
  }
  get pendingSats() {
    // Round the run total once so partial transaction fees carry across blocks.
    return Math.round(this.fees) - this.bankedSats;
  }
  get effectiveMode() {
    return this.recordedDuringLive ? 'practice' : this.mode;
  }
  get leaderboardEligible() {
    return this.mode === 'daily' || (this.mode === 'live' && !this.recordedDuringLive);
  }
  get gameBlocksToRetarget() {
    const remainingMs = Math.max(0, CONFIG.paceWindowMs - this.pace.elapsedMs);
    return Math.ceil((remainingMs * CONFIG.epochBlocks) / CONFIG.paceWindowMs);
  }
  get fallInterval() {
    const base = Math.max(
      CONFIG.minimumFall,
      CONFIG.baseFall * CONFIG.levelFallFactor ** (this.level - 1),
    );
    return base / (this.liveSpeed * this.difficultyFactor * (this.pace.percent / 100));
  }
  get ghostY() {
    if (!this.active) return -1;
    const { shape, x } = this.active;
    let y = this.active.y;
    while (this._fits(shape, x, y + 1)) y++;
    return y;
  }

  drainEvents() {
    return this.events.splice(0);
  }

  _notice(type, title, detail, extra = {}) {
    const seen = this.noticeCounts[type] || 0;
    this.noticeCounts[type] = seen + 1;
    this.events.push({ ...extra, type, title, detail: seen < 3 ? detail : '' });
  }

  _discover(name) {
    if (!name || this.collection.has(name)) return;
    this.collection.add(name);
    this.newEntries.push(name);
    this.events.push({ type: 'discover', name });
  }

  _observePiece(piece) {
    if (!piece) return;
    for (const name of flagNames(piece.tx)) this._discover(name);
    if (piece.linked) {
      this._discover('Linked pair');
      for (const name of flagNames(piece.linked.tx)) this._discover(name);
    }
  }

  _firstBacklogTime() {
    const threshold = (this.network.tipSeenAt ?? this.now) + CONFIG.backlogStartSeconds;
    return Math.max(this.now, threshold) + CONFIG.backlogEverySeconds;
  }

  _draw() {
    if (this.effectiveMode === 'live') this.pool.prune(this.now);
    const piece = this.dailyDealer
      ? this.dailyDealer.take(this.pool, this.purging)
      : this.pool.draw(this.level, this.network, this.purging);
    this._observePiece(piece);
    return piece;
  }

  _bestSlot() {
    let best = -1;
    for (let i = 0; i < this.tray.length; i++) {
      if (this.tray[i] && (best < 0 || this.tray[i].rate > this.tray[best].rate)) best = i;
    }
    return Math.max(0, best);
  }

  _refill() {
    if (this.phase === 'over') return;
    for (let i = 0; i < this.tray.length; i++) if (!this.tray[i]) this.tray[i] = this._draw();
    if (!this.manuallySelected || !this.tray[this.selected]) this.selected = this._bestSlot();
  }

  start() {
    if (this.phase !== 'ready') return false;
    this.phase = 'playing';
    this._marketChanges();
    this._spawn(this._draw());
    this._refill();
    if (this.network.pool || this.network.tipPool)
      this._discover(`Pool · ${this.network.tipPool || this.network.pool}`);
    return true;
  }

  _fits(shape, x, y) {
    return shape.every(([dx, dy]) => {
      const cx = x + dx,
        cy = y + dy;
      return cx >= 0 && cx < CONFIG.columns && cy >= 0 && cy < HEIGHT && !this.board[cy][cx];
    });
  }

  _topOut(reason) {
    if (this.effectiveMode === 'practice') {
      this.board = emptyBoard();
      this.combo = 0;
      this._notice('practiceReset', 'Fresh board', 'Practice clears the stack so you can keep playing.');
      return false;
    }
    this.finish(reason);
    return true;
  }

  _spawn(card, swapUsed = false) {
    this.active = null;
    this.fallMs = this.lockMs = this.lockResets = 0;
    this.swapUsed = swapUsed;
    if (!card || this.phase === 'over') return;
    const width = Math.max(...card.shape.map(([x]) => x)) + 1;
    const x = Math.floor((CONFIG.columns - width) / 2);
    const y = CONFIG.hiddenRows - 1;
    if (!this._fits(card.shape, x, y) && this._topOut('topOut')) return;
    this.active = { ...card, shape: card.shape.map((point) => [...point]), x, y, age: 0 };
    this.events.push({ type: 'spawn', txid: card.tx.txid, tier: card.tier, x, y, forced: !!card.forced });
  }

  _deal(ageOthers = true) {
    const slot = this.tray[this.selected] ? this.selected : this._bestSlot();
    const next = this.tray[slot] || this._draw();
    this.tray[slot] = null;
    this.manuallySelected = false;
    if (ageOthers) {
      for (let i = 0; i < this.tray.length; i++) {
        const passed = this.tray[i];
        if (passed && ++passed.age >= CONFIG.trayMaxAge) {
          this.tray[i] = null;
          this.events.push({ type: 'evict', slot: i, txid: passed.tx.txid, reason: 'age' });
        }
      }
    }
    this._spawn(next);
    this._refill();
  }

  _swap(slot) {
    if (this.swapUsed || !hasSlot(slot) || !this.tray[slot] || !this.active) return false;
    const incoming = this.tray[slot];
    const { x, y, ...outgoing } = this.active;
    this.tray[slot] =
      this.purging && outgoing.tier === 0
        ? null
        : { ...outgoing, shape: shapeForTx(outgoing.tx).shape, age: 0 };
    this.events.push({ type: 'swap', slot });
    this._spawn(incoming, true);
    this.manuallySelected = false;
    this._refill();
    return true;
  }

  _placeAt(shape, x, y, type) {
    const piece = this.active;
    if (!this._fits(shape, x, y)) return false;
    const grounded = !this._fits(piece.shape, piece.x, piece.y + 1);
    if (grounded && this.lockResets < CONFIG.maxLockResets) {
      this.lockMs = 0;
      this.lockResets++;
    }
    Object.assign(piece, { shape, x, y });
    this.events.push({ type, x, y });
    return true;
  }

  _award(points) {
    const earned = Math.round(points);
    this.score += earned;
    this.intervalPoints += earned;
    return earned;
  }

  action(name, arg) {
    if (name === 'pause') return this._togglePause();
    if (this.phase !== 'playing') return false;
    if (name === 'select') {
      if (!hasSlot(arg) || !this.tray[arg]) return false;
      this.selected = arg;
      this.manuallySelected = true;
      this.events.push({ type: 'select', slot: arg });
      return true;
    }
    if (!this.active) return false;
    const { shape, x, y } = this.active;
    if (name === 'swap') return this._swap(arg ?? this.selected);
    if (name === 'left' || name === 'right')
      return this._placeAt(shape, x + (name === 'left' ? -1 : 1), y, 'move');
    if (name === 'rotateCW' || name === 'rotateCCW') {
      const rotated = rotateShape(shape, name === 'rotateCW');
      for (const [dx, dy] of CONFIG.kicks)
        if (this._placeAt(rotated, x + dx, y + dy, 'rotate')) return true;
      return false;
    }
    if (name === 'soft') {
      if (!this._fits(shape, x, y + 1)) return false;
      this.active.y++;
      this.fallMs = 0;
      this._award(1);
      return true;
    }
    if (name === 'hard') {
      const toY = this.ghostY;
      this.events.push({ type: 'drop', x, fromY: y, toY, shape, tier: this.active.tier });
      this._award((toY - y) * 2);
      this.active.y = toY;
      this._lock();
      return true;
    }
    return false;
  }

  _togglePause() {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.events.push({ type: 'pause' });
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      const elapsed = this.pauseDelta;
      this.pauseDelta = 0;
      let at = 0;
      for (const entry of this.pausedFeed.splice(0)) {
        if (this.phase === 'over') break;
        this._advancePausedClock(entry.at - at);
        at = entry.at;
        this._applyFeed(entry.event);
      }
      if (this.phase !== 'over') this._advancePausedClock(elapsed - at);
      this.events.push({ type: 'resume' });
    } else return false;
    return true;
  }

  _advancePausedClock(ms) {
    if (ms <= 0) return;
    this.clockMs += ms;
    this._worldCheck();
  }

  update(dtMs) {
    if (!(dtMs > 0) || !Number.isFinite(dtMs)) return;
    if (this.phase === 'paused') {
      if (this.effectiveMode === 'live') this.pauseDelta += dtMs;
      return;
    }
    if (this.phase !== 'playing') return;
    this.partialTick += dtMs;
    while (this.partialTick >= CONFIG.tickMs && this.phase === 'playing') {
      this.partialTick -= CONFIG.tickMs;
      this._tick(CONFIG.tickMs);
    }
  }

  _tick(dt) {
    this.clockMs += dt;
    this.elapsedMs += dt;
    if (this.clockMs >= this.nextWorldCheck) this._worldCheck();
    if (this.phase !== 'playing') return;
    if (this.speedElapsed < CONFIG.speedEaseMs) {
      this.speedElapsed = Math.min(CONFIG.speedEaseMs, this.speedElapsed + dt);
      const fraction = this.speedElapsed / CONFIG.speedEaseMs;
      this.liveSpeed =
        this.speedFrom + (this.speedTo - this.speedFrom) * fraction * fraction * (3 - 2 * fraction);
    }
    if (this.freezeMs > 0) {
      this.freezeMs = Math.max(0, this.freezeMs - dt);
      return;
    }
    if (!this.active) return;
    this.pace.elapsedMs += dt;
    const { shape, x, y } = this.active;
    if (!this._fits(shape, x, y + 1)) {
      this.lockMs += dt;
      if (this.lockMs >= CONFIG.lockDelay) this._lock();
      return;
    }
    this.fallMs += dt;
    if (this.fallMs >= this.fallInterval) {
      this.fallMs -= this.fallInterval;
      this.active.y++;
    }
  }

  _worldCheck() {
    this.nextWorldCheck = this.clockMs + 1_000;
    const target = speedTarget(this.network, this.blockAge);
    if (Math.abs(this.speedTo - target) >= 0.001) {
      this.speedFrom = this.liveSpeed;
      this.speedTo = target;
      this.speedElapsed = 0;
    }
    if (this.blockAge >= 1_800 && !this.slowAnnounced) {
      this.slowAnnounced = true;
      this._discover('Slow block');
      this._notice('slowBlock', 'Slow block', 'Ten minutes is an average. This block is taking longer.');
    }
    if (this.now < this.nextBacklogAt || this.network.tipSeenAt == null) return;
    const opportunities = Math.floor((this.now - this.nextBacklogAt) / CONFIG.backlogEverySeconds) + 1;
    this.nextBacklogAt += CONFIG.backlogEverySeconds * opportunities;
    for (let i = 0; i < Math.min(CONFIG.maxBacklogRows, opportunities); i++) {
      if (this.phase === 'over' || !this._backlog()) break;
    }
  }

  _lock() {
    const piece = this.active;
    if (!piece) return;
    const { x, y, tier, shape, tx } = piece;
    const cells = shape.map(([dx, dy]) => ({ x: x + dx, y: y + dy, tier }));
    if (cells.every((p) => p.y < CONFIG.hiddenRows)) {
      if (!this._topOut('topOut')) this._deal();
      return;
    }
    for (const p of cells) {
      this.board[p.y][p.x] = {
        kind: 'normal',
        txid: tx.txid,
        pieceId: piece.pieceId,
        tier,
        fee: tx.fee,
        rate: tx.rate,
        vsize: tx.vsize,
        cellCount: shape.length,
        flags: tx.flags,
        tx,
      };
    }
    this.placedPieces++;
    this.placedVB[tier] += tx.vsize;
    this.events.push({ type: 'lock', cells, tier, txid: tx.txid });
    if (!this._clearRows()) this.combo = 0;
    this._recordPlacement();
    if (piece.linked) {
      this._spawn({ ...piece.linked, forced: true }, true);
    } else this._deal();
  }

  _recordPlacement() {
    const pace = this.pace;
    pace.pieces++;
    if (pace.elapsedMs < CONFIG.paceWindowMs) return;

    const averageMs = pace.elapsedMs / pace.pieces;
    const difference = CONFIG.paceTargetMs - averageMs;
    const gain = difference > 0 ? 125 : 50;
    const correction = Math.round((gain * difference) / CONFIG.paceTargetMs);
    const step = Math.abs(difference) <= CONFIG.paceToleranceMs
      ? 0
      : clamp(-CONFIG.paceMaxDropPct, CONFIG.paceMaxRisePct, correction);
    const previous = pace.percent;
    pace.percent = clamp(CONFIG.paceMinPct, CONFIG.paceMaxPct, previous + step);
    const direction = pace.percent > previous ? 'up' : pace.percent < previous ? 'down' : 'steady';
    this.events.push({
      type: 'paceRetarget',
      title: 'Difficulty ' + direction,
      detail: `${(averageMs / 1000).toFixed(1)}s per piece · ${(previous / 100).toFixed(2)}× → ${(pace.percent / 100).toFixed(2)}×`,
      averageMs,
      previous,
      percent: pace.percent,
    });
    pace.lastAverageMs = averageMs;
    pace.elapsedMs = 0;
    pace.pieces = 0;
  }

  _clearRows() {
    const rows = [];
    for (let y = 0; y < HEIGHT; y++) if (this.board[y].every(Boolean)) rows.push(y);
    if (!rows.length) return false;
    const level = this.level,
      removed = [];
    let basePoints = 0;
    for (const y of rows) {
      this.board[y].forEach((cell, x) => {
        removed.push({ x, y, tier: cell.tier });
        basePoints += TIERS[cell.tier].points;
        if (cell.kind !== 'backlog') this.fees += cell.fee / cell.cellCount;
      });
    }
    const count = rows.length;
    const rowsMultiplier = [0, 1, 1.5, 2][count] ?? 3;
    const levelMultiplier = 1 + 0.1 * (level - 1);
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const comboMultiplier = 1 + 0.1 * Math.min(10, this.combo - 1);
    const points = this._award(
      basePoints * rowsMultiplier * levelMultiplier * this.heat * comboMultiplier,
    );
    const full = new Set(rows);
    this.board = [
      ...Array.from({ length: count }, emptyRow),
      ...this.board.filter((_, y) => !full.has(y)),
    ];
    this.rows += count;
    const wasFull = this.templateRows >= CONFIG.fullTemplateRows;
    this.templateRows = Math.min(CONFIG.fullTemplateRows, this.templateRows + count);
    this.events.push({
      type: 'clear',
      rows,
      removed,
      count,
      points,
      combo: this.combo,
      title: count === 1 ? 'Row packed' : `${count} rows packed`,
      detail: `+${format(points)} points`,
    });
    if (this.level !== level)
      this._notice('level', `Level ${this.level}`, 'Base drop speed increased.', { level: this.level });
    if (!wasFull && this.templateRows === CONFIG.fullTemplateRows) {
      const bonus = this._award(CONFIG.fullTemplatePoints * this.level);
      this._notice('fullTemplate', 'Full template', 'Your next block is completely packed.', {
        points: bonus,
      });
    }
    return true;
  }

  _backlog() {
    const count = new Set(
      this.board
        .flat()
        .filter((cell) => cell?.kind === 'backlog')
        .map((cell) => cell.pieceId),
    ).size;
    if (count >= CONFIG.maxBacklogRows) return false;
    if (this.board[0].some(Boolean) && this._topOut('backlog')) return false;
    const gaps = new Set();
    const gapCount = 1 + Math.floor(this.backlogRandom() * 3);
    while (gaps.size < gapCount) gaps.add(Math.floor(this.backlogRandom() * CONFIG.columns));
    const pieceId = `backlog-${++this.backlogSerial}`;
    this.board.shift();
    this.board.push(
      Array.from({ length: CONFIG.columns }, (_, x) =>
        gaps.has(x)
          ? null
          : {
              kind: 'backlog',
              txid: null,
              pieceId,
              tier: 0,
              fee: 0,
              rate: 0,
              cellCount: 1,
            },
      ),
    );
    this._liftActive();
    this._notice('backlog', 'Backlog rising', 'Fill the gaps, or wait for the next mined block.', {
      gaps: [...gaps],
    });
    return true;
  }

  _liftActive() {
    if (!this.active) return;
    let { x, y, shape } = this.active;
    while (y >= 0 && !this._fits(shape, x, y)) y--;
    if (y < 0) this._topOut('topOut');
    else this.active.y = y;
  }

  _settle() {
    for (let x = 0; x < CONFIG.columns; x++) {
      let to = HEIGHT - 1;
      for (let y = HEIGHT - 1; y >= 0; y--) if (this.board[y][x]) this.board[to--][x] = this.board[y][x];
      while (to >= 0) this.board[to--][x] = null;
    }
  }

  _marketChanges() {
    const { mempool } = this.network;
    const purging =
      Number.isFinite(mempool.minFee) &&
      Number.isFinite(mempool.relayFee) &&
      mempool.minFee > mempool.relayFee;
    const spiking = this.heat >= CONFIG.spikeHeat;
    const empty = Number.isFinite(mempool.vsize) && mempool.vsize < CONFIG.depthThresholds[0];
    if (purging && !this.purging) {
      const slots = [];
      for (let i = 0; i < this.tray.length; i++)
        if (this.tray[i]?.tier === 0) {
          slots.push(i);
          this.tray[i] = null;
        }
      this._discover('Mempool purge');
      this._notice('purge', 'Mempool full', 'The node is dropping its cheapest transactions.', { slots });
    }
    if (spiking && !this.spiking) {
      this._discover('Fee spike');
      this._notice('feeSpike', 'Fee spike', 'Blockspace is in demand. Packed rows earn more points.', {
        heat: this.heat,
      });
    }
    if (empty && !this.emptyMarket)
      this._notice(
        'emptyMempool',
        'Mempool nearly empty',
        'Everything fits next block. Colors show relative fee rank.',
      );
    this.purging = purging;
    this.spiking = spiking;
    this.emptyMarket = empty;
  }

  _resupply() {
    if (this.phase !== 'playing') return;
    if (!this.active) {
      if (this.tray.some(Boolean)) this._deal(false);
      else this._spawn(this._draw());
    }
    this._refill();
  }

  feed(event) {
    if (!event || typeof event.type !== 'string' || this.phase === 'over') return false;
    if (this.phase === 'paused') this.pausedFeed.push({ at: this.pauseDelta, event });
    else this._applyFeed(event);
    return true;
  }

  _applyFeed(event) {
    switch (event.type) {
      case 'snapshot':
      case 'stats': {
        const oldAge = this.blockAge;
        const tipChanged = event.tipSeenAt != null && event.tipSeenAt !== this.network.tipSeenAt;
        // A new provider's snapshot can omit capabilities available on the previous one.
        this.network = networkPatch(event.type === 'snapshot' ? {} : this.network, event);
        if (event.source) this._setSource(event.source);
        else if (this.source) this.network.source = this.source;
        if (event.txs) {
          this.pool.add(event.txs, this.now);
          this.dailyDealer?.observe(event.txs);
        }
        if (tipChanged) {
          this.slowAnnounced = false;
          const jumped =
            event.type === 'stats' &&
            this.blockAge > CONFIG.backlogStartSeconds &&
            this.blockAge - oldAge >= CONFIG.backlogEverySeconds;
          this.nextBacklogAt = jumped ? this.now : this._firstBacklogTime();
        }
        if (Number.isFinite(event.difficulty?.previousChangePct) && !this.adjustedHeights.size) {
          this.difficultyFactor = difficultySpeed(event.difficulty.previousChangePct);
        }
        if (this.phase === 'playing') {
          this._marketChanges();
          this._worldCheck();
          if (
            event.difficulty?.remainingBlocks === 0 &&
            Number.isFinite(event.difficulty.actualChangePct)
          ) {
            this._adjustDifficulty(
              event.difficulty.actualChangePct,
              event.difficulty.nextRetargetHeight ?? this.network.tipHeight,
            );
          }
          this._resupply();
        }
        break;
      }
      case 'txs':
        this.pool.add(event.txs, this.now);
        this.dailyDealer?.observe(event.txs);
        this._resupply();
        break;
      case 'source':
        this._setSource(event);
        break;
      case 'replaced':
        this._replace(event);
        break;
      case 'linkedPair':
        this._linkPair(event);
        break;
      case 'difficultyAdjusted':
        this._adjustDifficulty(event.changePct, event.height);
        break;
      case 'block':
        this._block(event);
        break;
    }
  }

  _setSource(source) {
    this.source = source;
    this.network.source = source;
    if (this.mode === 'live' && source.mode === 'recorded') this.recordedDuringLive = true;
    if (source.capabilities) {
      this.network.capabilities = source.capabilities;
      if (source.capabilities.hasHistogram === false) this.network.feeHistogram = [];
    }
    this.events.push({ ...source, type: 'source' });
  }

  _adjustDifficulty(changePct, height) {
    if (!Number.isFinite(changePct) || !Number.isFinite(height) || this.adjustedHeights.has(height))
      return;
    this.adjustedHeights.add(height);
    this.difficultyFactor = difficultySpeed(changePct);
    this._discover('Difficulty adjustment');
    const change = `${changePct >= 0 ? '+' : '−'}${Math.abs(changePct).toFixed(1)}%`;
    this._notice(
      'difficulty',
      `Bitcoin difficulty ${change}`,
      'Bitcoin retunes its target about every two weeks.',
      { changePct, height },
    );
  }

  _unbundle(piece) {
    delete piece.linked;
    piece.rate = piece.tx.rate;
    piece.tier = tierClassifier(this.network, this.pool.recent.values())(piece.rate, piece.tx.txid);
  }

  _replace({ oldTxid, newTx }) {
    if (!oldTxid || !newTx || oldTxid === newTx.txid) return;
    this.pool.retire(oldTxid);
    this.pool.add([newTx], this.now);
    this.dailyDealer?.observe([newTx]);
    const removed = [];
    this.board.forEach((row, y) =>
      row.forEach((cell, x) => {
        if (cell?.txid === oldTxid) {
          removed.push({ x, y, tier: cell.tier });
          row[x] = null;
        }
      }),
    );
    const slots = [];
    for (let i = 0; i < this.tray.length; i++) {
      const card = this.tray[i];
      if (card?.tx.txid === oldTxid) {
        slots.push(i);
        const replacement = this.pool.specific(newTx, this.network, this.now);
        this.tray[i] = this.purging && replacement?.tier === 0 ? null : replacement;
        this._observePiece(this.tray[i]);
      } else if (card?.linked?.tx.txid === oldTxid) {
        this._unbundle(card);
        if (this.purging && card.tier === 0) this.tray[i] = null;
        slots.push(i);
      }
    }
    const falling = this.active?.tx.txid === oldTxid;
    if (falling) {
      const replacement = this.pool.specific(newTx, this.network, this.now);
      this._observePiece(replacement);
      this._spawn(this.purging && replacement?.tier === 0 ? null : replacement, this.swapUsed);
    } else if (this.active?.linked?.tx.txid === oldTxid) this._unbundle(this.active);
    if (slots.length || removed.length || falling) {
      this._discover('Fee bump');
      this._notice('feeBump', 'Fee bump', 'A sender replaced a waiting transaction.', {
        slots,
        removed,
        oldTxid,
        newTxid: newTx.txid,
      });
    }
    this._resupply();
  }

  _linkPair({ parentTx, childTx, slot }) {
    if (this.phase !== 'playing' || !parentTx || !childTx || parentTx.txid === childTx.txid) return;
    const parents = childTx.parentTxids || (childTx.parentTxid ? [childTx.parentTxid] : []);
    if (
      parents.length !== 1 ||
      parents[0] !== parentTx.txid ||
      parentTx.parentTxid ||
      parentTx.parentTxids?.length
    )
      return;
    const ids = [parentTx.txid, childTx.txid];
    if (this.active && (ids.includes(this.active.tx.txid) || ids.includes(this.active.linked?.tx.txid)))
      return;
    const oldParent = this.tray.findIndex((card) => card?.tx.txid === parentTx.txid);
    const oldChild = this.tray.findIndex((card) => card?.tx.txid === childTx.txid);
    if (
      (oldParent < 0 && this.pool.used.has(parentTx.txid)) ||
      (oldChild < 0 && this.pool.used.has(childTx.txid))
    )
      return;
    this.pool.add([parentTx, childTx], this.now);
    const p = this.pool.recent.get(parentTx.txid),
      c = this.pool.recent.get(childTx.txid);
    if (!p || !c || c.fee / c.vsize <= p.fee / p.vsize) return;
    const rate = (p.fee + c.fee) / (p.vsize + c.vsize);
    const tier = tierClassifier(this.network, this.pool.recent.values())(rate, p.txid);
    if (this.purging && tier === 0) return;
    const parent = oldParent >= 0 ? this.tray[oldParent] : this.pool.specific(p, this.network, this.now);
    const child = oldChild >= 0 ? this.tray[oldChild] : this.pool.specific(c, this.network, this.now);
    if (!parent || !child) return;
    const target = oldParent >= 0 ? oldParent : hasSlot(slot) ? slot : this.selected;
    if (oldChild >= 0) this.tray[oldChild] = null;
    this.tray[target] = { ...parent, rate, tier, linked: { ...child, rate, tier } };
    this._observePiece(this.tray[target]);
    this._notice('linkedPair', 'Linked pair', 'Place the parent to bring its child down next.', {
      slot: target,
    });
    this._refill();
  }

  _block(event) {
    if (
      !event.hash ||
      !Number.isSafeInteger(event.height) ||
      event.height < 0 ||
      this.blockHashes.has(event.hash)
    )
      return;
    this.blockHashes.add(event.hash);
    const seenAt = Number.isFinite(event.seenAt) ? event.seenAt : this.now;
    const interval = Math.max(0, seenAt - (this.network.tipSeenAt ?? seenAt));
    this.network = {
      ...this.network,
      tipHeight: event.height,
      tipHash: event.hash,
      tipSeenAt: seenAt,
      pool: event.pool,
      tipPool: event.pool,
    };
    this.nextBacklogAt = this._firstBacklogTime();
    this.slowAnnounced = false;
    const empty = event.txCount === 1;
    const exact = Array.isArray(event.confirmedTxids);
    const estimated = !exact && event.estimated === true && Number.isFinite(event.p10Rate);
    const ids = new Set(empty ? [] : event.confirmedTxids || []);
    for (const id of ids) this.pool.retire(id);
    if (this.phase !== 'playing') return;
    const walletBefore = this.score;
    this.freezeMs = CONFIG.blockFreezeMs;
    const removed = [],
      confirmedIds = new Set();
    let confirmedCells = 0,
      sweepBase = 0;
    this.board.forEach((row, y) =>
      row.forEach((cell, x) => {
        if (!cell) return;
        const backlog = cell.kind === 'backlog';
        const mined =
          !empty && !backlog && (ids.has(cell.txid) || (estimated && cell.rate >= event.p10Rate));
        if (!backlog && !mined) return;
        removed.push({ x, y, tier: cell.tier, kind: cell.kind });
        row[x] = null;
        if (mined) {
          confirmedCells++;
          confirmedIds.add(cell.txid);
          if (exact) this.confirmedIds.add(cell.txid);
          sweepBase += TIERS[cell.tier].points * 2;
          this.fees += cell.fee / cell.cellCount;
        }
      }),
    );
    const sweepPoints = this._award(sweepBase * (1 + 0.1 * (this.level - 1)));
    do {
      this._settle();
    } while (this._clearRows());
    const rowPoints = this.score - walletBefore - sweepPoints;
    for (let i = 0; i < this.tray.length; i++) {
      const card = this.tray[i];
      if (card && ids.has(card.tx.txid)) this.tray[i] = null;
      else if (card?.linked && ids.has(card.linked.tx.txid)) {
        this._unbundle(card);
        if (this.purging && card.tier === 0) this.tray[i] = null;
      }
    }
    if (this.active && ids.has(this.active.tx.txid)) this.active = null;
    else if (this.active?.linked && ids.has(this.active.linked.tx.txid)) this._unbundle(this.active);
    const fill = Math.min(1, this.templateRows / CONFIG.fullTemplateRows);
    const subsidy = (subsidySats(event.height) / 100_000) * this.level * fill;
    const blockReward = Math.round(subsidy + CONFIG.feeBonusRatio * this.intervalPoints * fill);
    const subsidyBonus = Math.round(subsidy),
      feeBonus = blockReward - subsidyBonus;
    const bankedSats = this.pendingSats;
    this.bankedSats += bankedSats;
    this.score += bankedSats + blockReward;
    this.intervalPoints = 0;
    this.templateRows = 0;
    const { type, confirmedTxids, ...details } = event;
    const result = {
      ...details,
      seenAt,
      interval,
      fill,
      subsidyBonus,
      feeBonus,
      blockReward,
      sweepPoints,
      rowPoints,
      bankedSats,
      walletBefore,
      walletAfter: this.score,
      payoutPoints: this.score - walletBefore,
      exact,
      estimated,
      confirmedCells,
      confirmedTxs: confirmedIds.size,
      empty,
    };
    this.blocks.push(result);
    if (event.pool) this._discover(`Pool · ${event.pool}`);
    if (empty) this._discover('Empty block');
    if (interval >= 1_800) this._discover('Slow block');
    this._notice(
      'block',
      empty ? 'Empty block' : `Block ${format(event.height)} mined`,
      empty
        ? 'The miner included no waiting transactions.'
        : Number.isInteger(event.txCount)
          ? `${event.pool || 'A miner'} confirmed ${format(event.txCount)} transactions.`
          : `${event.pool || 'A miner'} added this block to the chain.`,
      { ...result, confirmedTxids: [...ids], removed },
    );
    if (event.height > 0 && event.height % CONFIG.halvingBlocks === 0) {
      this._discover('Halving');
      this._notice('halving', 'Bitcoin halving', 'The new bitcoin issued per block just halved.', {
        height: event.height,
      });
    }
    this._liftActive();
    this._resupply();
  }

  finish(reason = 'ended') {
    if (this.phase === 'over') return false;
    this.reason = reason;
    this.phase = 'over';
    this.pausedFeed.length = 0;
    this.events.push({ type: 'over', reason });
    return true;
  }

  results() {
    const lastBlock = this.blocks.at(-1);
    const fill =
      this.mode === 'daily' && lastBlock && !this.templateRows
        ? lastBlock.fill
        : this.templateRows / CONFIG.fullTemplateRows;
    const most = this.placedVB.indexOf(Math.max(...this.placedVB));
    const learning = this.placedPieces
      ? `You placed ${format(Math.round(this.placedVB[most]))} vB of ${TIERS[most].name.toLowerCase()} transactions. Miners compare fees per virtual byte.`
      : 'A Bitcoin block holds about one million virtual bytes. Higher fee rates can give waiting transactions priority.';
    return {
      mode: this.effectiveMode,
      reason: this.reason,
      score: this.score,
      level: this.level,
      rows: this.rows,
      fees: Math.round(this.fees),
      bankedSats: this.bankedSats,
      pendingSats: this.pendingSats,
      blocks: [...this.blocks],
      confirmed: this.confirmed,
      bestCombo: this.bestCombo,
      newEntries: [...this.newEntries],
      fill,
      learning,
      elapsedMs: this.elapsedMs,
      placedPieces: this.placedPieces,
    };
  }
}
