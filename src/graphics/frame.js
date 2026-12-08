import { GRAPHIC_TIERS, WIDTH, HIDDEN, HEIGHT, typeMark } from './art.js';

const boundedTier = (value) => Math.max(0, Math.min(4, Math.trunc(Number(value)) || 0));
const visible = ({ x, y }) => x >= 0 && x < WIDTH && y > HIDDEN - 1 && y < HIDDEN + HEIGHT;
const location = (p) => p.y * WIDTH + p.x;
const sweepArrival = (y) => Math.min(0.7, (0.75 * (HIDDEN + HEIGHT + 0.34 - y)) / (HEIGHT + 1.7));
const easeToCell = (time) => 1 - (1 - Math.min(1, Math.max(0, time / 90))) ** 2;
export class BoardFrame {
  constructor(options) {
    this.options = options;
    this.refs = [];
    this.settled = [];
    this.display = this.settled;
    this.falling = [];
    this.ghost = [];
    this.layoutVersion = 0;
    this.lastKey = '';
    this.lastTime = 0;
    this.animations = [];
  }
  layout(game, t) {
    this.lastTime = t;
    let dirty = this.refs.length === 0;
    for (let y = HIDDEN; y < HIDDEN + HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++) {
        const i = (y - HIDDEN) * WIDTH + x,
          cell = game.board?.[y]?.[x] ?? null;
        if (this.refs[i] !== cell) {
          dirty = true;
          this.refs[i] = cell;
        }
      }
    if (dirty) {
      const seen = new Set();
      this.settled.length = 0;
      for (let i = 0; i < this.refs.length; i++) {
        const c = this.refs[i];
        if (!c) continue;
        const id = c.pieceId ?? c.txid ?? c.tx?.txid;
        let mark = typeMark(c.flags ?? c.tx?.flags);
        if (mark && id != null) {
          if (seen.has(id)) mark = 0;
          else seen.add(id);
        }
        this.settled.push({
          x: i % WIDTH,
          y: HIDDEN + Math.floor(i / WIDTH),
          tier: boundedTier(c.tier),
          mark,
          source: c,
        });
      }
    }
    const a = game.active;
    this.falling.length = 0;
    this.ghost.length = 0;
    if (a && Array.isArray(a.shape)) {
      const id = a.tx?.txid ?? a.pieceId ?? a;
      const stable = this.activeId === id;
      const x = a.x,
        y = a.y;
      if (!stable || this.targetX !== x || this.targetY !== y) {
        const slide =
          stable &&
          !this.options.reducedMotion &&
          game.phase === 'playing' &&
          Math.abs(x - this.targetX) <= 1 &&
          Math.abs(y - this.targetY) <= 1;
        const previousEase = slide ? easeToCell(t - this.moveTime) : 1;
        this.fromX = slide ? this.fromX + (this.targetX - this.fromX) * previousEase : x;
        this.fromY = slide ? this.fromY + (this.targetY - this.fromY) * previousEase : y;
        this.targetX = x;
        this.targetY = y;
        this.moveTime = t;
        this.activeId = id;
      }
      const ease = this.options.reducedMotion ? 1 : easeToCell(t - this.moveTime);
      this.drawX = this.fromX + (x - this.fromX) * ease;
      this.drawY = this.fromY + (y - this.fromY) * ease;
      const tier = boundedTier(a.tier),
        mark = typeMark(a.tx?.flags ?? a.flags);
      const ghostY = Number(game.ghostY);
      for (const [dx, dy] of a.shape) {
        const current = { x: this.drawX + dx, y: this.drawY + dy, tier, mark: 0 };
        if (visible(current)) {
          current.mark = this.falling.length === 0 ? mark : 0;
          this.falling.push(current);
        }
        const ghost = { x: x + dx, y: ghostY + dy, tier };
        if (this.options.ghost && Number.isFinite(ghostY) && ghostY !== y && visible(ghost))
          this.ghost.push(ghost);
      }
    } else {
      this.activeId = null;
    }
    const serialized = this.falling
      .concat(this.ghost)
      .map((c) => [c.x.toFixed(3), c.y.toFixed(3), c.tier, c.mark].join(','))
      .join(';');
    const swept = this.animateCollapse(t);
    if (dirty || swept || this.wasSweeping || serialized !== this.lastKey) {
      this.layoutVersion++;
      this.lastKey = serialized;
    }
    this.wasSweeping = swept;
  }
  animateCollapse(t) {
    this.display = this.settled;
    if (this.options.reducedMotion) return false;
    const block = this.animations.findLast(
      (fx) => fx.type === 'block' && fx.before.length && t < fx.start + fx.life,
    );
    if (!block) return false;
    const progress = Math.max(0, (t - block.start) / block.life);
    if (progress < 0.75) {
      // The rules can settle immediately. Visually retain each exact source cell until the beam reaches it.
      this.display = block.before.filter(
        (p) => !block.removedAt.has(location(p)) || progress < sweepArrival(p.y),
      );
    } else {
      const fall = Math.min(1, ((progress - 0.75) / 0.25) ** 2);
      this.display = this.settled.map((p) => {
        const previousY = block.starts.get(p.source);
        return previousY === undefined || previousY === p.y
          ? p
          : { ...p, y: previousY + (p.y - previousY) * fall };
      });
    }
    return true;
  }
  push(event) {
    const t = this.lastTime;
    const e = event || {};
    let fx;
    if (e.type === 'block') {
      const removed = (e.removed || []).filter(visible);
      const before = this.display.slice();
      fx = {
        type: 'block',
        start: t,
        life: 1200,
        removed: removed.slice(0, 118),
        before,
        removedAt: new Set(removed.map(location)),
        starts: new Map(before.map((p) => [p.source, p.y])),
      };
    } else if (e.type === 'lock') {
      fx = { type: 'impact', start: t, life: 240, cells: (e.cells || []).filter(visible) };
    } else if (e.type === 'drop') {
      fx = {
        type: 'trail',
        start: t,
        life: 180,
        shape: e.shape || [],
        x: e.x,
        from: e.fromY,
        to: e.toY,
        tier: boundedTier(e.tier),
      };
    } else if (e.type === 'clear') {
      fx = { type: 'rows', start: t, life: 360, rows: (e.rows || []).filter((y) => y >= HIDDEN) };
    } else if (e.type === 'feeBump' && e.removed?.length) {
      fx = { type: 'impact', start: t, life: 330, cells: e.removed.filter(visible) };
    }
    if (fx) {
      this.animations.push(fx);
      if (this.animations.length > 28) this.animations.shift();
    }
  }
  effects(t) {
    this.animations = this.animations.filter((fx) => t - fx.start < fx.life);
    const glow = [],
      lines = [];
    let dim = 0;
    const quiet = this.options.reducedMotion;
    const light = (x, y, w, h, col, strength = 1) => glow.push({ x, y, w, h, col, strength });
    const line = (x, y, w, h, col, strength = 1) => lines.push({ x, y, w, h, col, strength });
    for (const fx of this.animations) {
      const f = Math.max(0, Math.min(1, (t - fx.start) / fx.life)),
        a = 1 - f;
      if (fx.type === 'block') {
        dim = Math.max(dim, Math.sin(Math.PI * f) * (quiet ? 0.12 : 0.39));
        if (quiet) {
          for (const c of fx.removed) light(c.x, c.y, 0.9, 0.9, '#ffde9b', a * 0.5);
          continue;
        }
        const sweep = HIDDEN + HEIGHT + 0.34 - (HEIGHT + 1.7) * Math.min(1, f / 0.75);
        if (f < 0.76) {
          line(5.5, sweep, 12, 0.85, '#ea873f', 0.48);
          line(5.5, sweep, 12, 0.16, '#fff1b8', 1);
          line(5.5, sweep + 0.14, 12, 0.06, '#ffb457', 0.75);
        }
        fx.removed.forEach((c, i) => {
          const wait = sweepArrival(c.y);
          const rise = Math.max(0, Math.min(1, (f - wait) / (1 - wait)));
          if (!rise) return;
          const seed = Math.sin((i + 1) * 31.62);
          if (c.kind === 'backlog') {
            light(
              c.x + seed * rise * 0.6,
              c.y + rise * 0.58,
              0.52 * (1 - rise) + 0.06,
              0.48 * (1 - rise) + 0.06,
              '#c0c9c4',
              (1 - rise) * 0.73,
            );
          } else {
            const targetX = 6.8 + seed * 2.8;
            const x = c.x + (targetX - c.x) * rise ** 2 + Math.sin(rise * Math.PI) * seed * 0.8;
            const y = c.y - (c.y - HIDDEN + 2) * rise ** 1.55;
            light(x, y, 0.34 * (1 - rise) + 0.1, 0.45 + rise * 0.56, '#ffca80', 0.84 * (1 - rise) + 0.14);
          }
        });
      } else if (fx.type === 'impact') {
        for (const [i, c] of fx.cells.entries()) {
          const color = GRAPHIC_TIERS[boundedTier(c.tier)].light;
          line(c.x, c.y + 0.42, 0.82, 0.11, color, a * 0.5);
          if (!quiet) {
            const dir = i % 2 ? 1 : -1;
            light(
              c.x + dir * (0.28 + f * 0.56),
              c.y + 0.33 - Math.sin(f * Math.PI) * 0.28,
              0.12 * a + 0.022,
              0.1 * a + 0.02,
              color,
              a,
            );
          }
        }
      } else if (fx.type === 'rows') {
        for (const y of fx.rows) {
          line(5.5, y, 12, quiet ? 0.35 : 1.05 * a + 0.1, '#ffc788', 0.73 * a);
          if (!quiet)
            for (let x = 0; x < 12; x += 2)
              light(
                x + f * 0.35,
                y - f * (0.5 + (x % 3) * 0.17),
                0.1 + a * 0.09,
                0.16 + a * 0.12,
                '#ffe8ad',
                a,
              );
        }
      } else if (fx.type === 'trail' && !quiet && fx.to > fx.from) {
        const cols = new Map();
        for (const [x, y] of fx.shape) cols.set(x, Math.max(y, cols.get(x) ?? y));
        for (const [x, y] of cols) {
          const bottom = fx.to + y;
          const span = Math.max(0, Math.min(bottom - HIDDEN + 0.5, fx.to - fx.from, 7));
          if (span > 0)
            light(fx.x + x, bottom - span * 0.5, 0.67, span, GRAPHIC_TIERS[fx.tier].color, a * 0.34);
        }
      }
    }
    return { glow, lines, dim };
  }
}
