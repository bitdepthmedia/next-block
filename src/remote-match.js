import { INPUTS, Timeline } from './timeline.js';
import { RULESET } from './game/config.js';

export const ROOM_ID = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
export const REMOTE_PROTOCOL = 'bitblock-v1-' + RULESET;
export const PROGRESS_INTERVAL = 250;
export const MAX_BATCH_INPUTS = 24;
const MAX_INPUTS_PER_TICK = 12;

// The room replays each board independently. The browser sends controls, never scores or outcomes.
export class RemoteReplay {
  constructor(recording, seed) {
    this.timeline = new Timeline({ mode: 'remote', recording, seed });
    this.inputTick = -1;
    this.inputCount = 0;
    this.timeline.game.drainEvents();
  }

  get tick() {
    return this.timeline.tick;
  }

  get game() {
    return this.timeline.game;
  }

  advance(tick, inputs) {
    if (!Number.isInteger(tick) || tick < this.tick || !Array.isArray(inputs) || inputs.length > MAX_BATCH_INPUTS)
      return null;
    let lastTick = this.inputTick, count = this.inputCount, previous = this.tick;
    for (const entry of inputs) {
      if (!Array.isArray(entry) || entry.length < 2 || entry.length > 3) return null;
      const [at, name, arg] = entry;
      if (!Number.isInteger(at) || at < previous || at > tick || !INPUTS.has(name) || name === 'pause')
        return null;
      if (name === 'select' || name === 'swap') {
        if (!Number.isInteger(arg) || arg < 0 || arg > 2) return null;
      } else if (entry.length !== 2) return null;
      count = at === lastTick ? count + 1 : 1;
      if (count > MAX_INPUTS_PER_TICK) return null;
      lastTick = previous = at;
    }

    let used = 0;
    for (const [at, name, arg] of inputs) {
      this.stepTo(at);
      if (this.game.phase === 'over') break;
      this.timeline.input(name, arg);
      this.game.drainEvents();
      this.inputCount = at === this.inputTick ? this.inputCount + 1 : 1;
      this.inputTick = at;
      used++;
    }
    this.stepTo(tick);
    return inputs.slice(0, used);
  }

  stepTo(tick) {
    while (this.tick < tick && this.game.phase !== 'over') {
      this.timeline.step();
      this.game.drainEvents();
    }
  }
}
