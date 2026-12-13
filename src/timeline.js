// Browser play and leaderboard verification use the same clock and input order.
import { Game } from './game/index.js';

export const STEP_MS = 20;
export const INPUTS = new Set([
  'left',
  'right',
  'rotateCW',
  'rotateCCW',
  'soft',
  'hard',
  'select',
  'swap',
  'pause',
]);

export class Timeline {
  constructor(descriptor, preferences = {}) {
    this.mode = descriptor.mode;
    this.recording = descriptor.recording ?? null;
    const initial = this.recording ?? descriptor;
    this.game = new Game({
      mode: this.mode,
      seed: descriptor.seed ?? initial.seed,
      snapshot: initial.snapshot,
      txs: initial.txs,
      now: initial.startTime,
      dailyTape: ['daily', 'remote'].includes(this.mode) ? this.recording : undefined,
      ...preferences,
    });
    this.tick = 0;
    this.tapeTime = 0;
    this.tapeIndex = 0;
    this.tapeSpeed = 1;
    this.game.start();
  }

  input(name, arg) {
    if (INPUTS.has(name)) return this.game.action(name, arg);
    return false;
  }

  step() {
    const game = this.game;
    if (game.phase === 'over') return;
    this.tick++;
    if (this.recording && game.phase === 'playing') {
      const targetTime = this.tapeTime + STEP_MS * this.tapeSpeed;
      const events = this.recording.events;
      while (this.tapeIndex < events.length && events[this.tapeIndex].at <= targetTime) {
        const entry = events[this.tapeIndex++];
        game.update(Math.max(0, entry.at - this.tapeTime));
        this.tapeTime = entry.at;
        game.feed(entry.event);
      }
      game.update(targetTime - this.tapeTime);
      this.tapeTime = targetTime;
    } else {
      game.update(STEP_MS);
    }
    if (this.recording && this.tapeTime >= this.recording.durationMs + 1200 && game.phase === 'playing') {
      game.finish(this.mode === 'daily' ? 'Daily block complete' : 'Recording complete');
    }
  }
}

export function verifyRun(descriptor, { ticks, journal, end }, feedEvents = []) {
  if (
    !Number.isInteger(ticks) ||
    ticks < 0 ||
    ticks > 360000 ||
    !Array.isArray(journal) ||
    journal.length > 90000
  ) {
    throw Error('Run length exceeds the replay limit.');
  }
  const replay = new Timeline(descriptor);
  let previous = -1;
  let nextFeed = 0;
  const inputsPerTick = new Map();
  for (const entry of journal) {
    if (!Array.isArray(entry) || entry.length < 2 || entry.length > 3) throw Error('Invalid input.');
    const [at, name, arg] = entry;
    if (!Number.isInteger(at) || at < previous || at < 0 || at > ticks)
      throw Error('Inputs are out of order.');
    previous = at;
    while (replay.tick < at && replay.game.phase !== 'over') replay.step();
    if (replay.game.phase === 'over') throw Error('Input arrived after the run ended.');
    if (name === 'net') {
      const event = feedEvents[nextFeed++];
      if (!event || event.seq !== arg || (event.type === 'source' && event.mode === 'recorded'))
        throw Error('Live feed continuity lost.');
      replay.game.feed(event);
    } else {
      if (
        !INPUTS.has(name) ||
        (['select', 'swap'].includes(name) && (!Number.isInteger(arg) || arg < 0 || arg > 2))
      ) {
        throw Error('Unknown control.');
      }
      const count = (inputsPerTick.get(at) ?? 0) + 1;
      if (count > 16) throw Error('Too many controls in one tick.');
      inputsPerTick.set(at, count);
      replay.input(name, arg);
    }
    replay.game.drainEvents();
  }
  while (replay.tick < ticks && replay.game.phase !== 'over') {
    replay.step();
    replay.game.drainEvents();
  }
  if (replay.tick !== ticks) throw Error('Run extends beyond top-out.');
  if (end === 'retired' && replay.game.phase !== 'over') replay.game.finish('Run ended');
  if (replay.game.phase !== 'over') throw Error('Run is still in progress.');
  return { result: replay.game.results(), consumed: nextFeed };
}
