import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { STEP_MS, verifyRun } from '../src/timeline.js';
import { RULESET } from '../src/game/config.js';

const DAY = 86400000;
export const utcDay = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);

const readScores = (file) => file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

export function createScores(relay, file, earlierScoresFile) {
  let scores = readScores(file);
  const runs = new Map();
  let history = [];
  const unsubscribe = relay.subscribe((event) => {
    history.push(event);
    if (history.length > 18000) history = history.slice(-15000);
  });

  async function create(mode) {
    const now = Date.now(),
      day = utcDay(now);
    for (const [id, run] of runs) if (now - run.opened > 2 * 3600000) runs.delete(id);
    if (runs.size >= 160) throw Error('Run capacity reached. Try Practice in the meantime.');
    let descriptor;
    if (mode === 'daily') {
      const recording = await relay.daily(day);
      if (!recording?.events?.length) throw Error('The daily recording is unavailable.');
      descriptor = { mode, day, recording, seed: recording.seed };
    } else if (mode === 'live') {
      const state = relay.snapshot();
      if (state.source?.mode === 'recorded' || !state.txs?.length || !state.snapshot?.tipHash)
        throw Error('The live feed is reconnecting.');
      descriptor = {
        mode,
        day,
        seed: state.seed,
        startTime: now / 1000,
        snapshot: state.snapshot,
        txs: state.txs,
        source: state.source,
        sequence: state.sequence,
      };
    } else throw Error('Choose a ranked mode.');
    const id = randomUUID();
    const epoch = Math.floor((descriptor.snapshot ?? descriptor.recording.snapshot).tipHeight / 2016);
    runs.set(id, { opened: now, descriptor, epoch });
    return { ...descriptor, id, ruleset: RULESET };
  }

  function finish(id, body) {
    const run = runs.get(id);
    if (!run || Date.now() - run.opened > 2 * 3600000) throw Error('Run ticket expired.');
    if (run.receipt) return run.receipt;
    if (body.ticks * STEP_MS > Date.now() - run.opened + 2500)
      throw Error('Run clock does not match the session.');
    const d = run.descriptor;
    const events = d.mode === 'live' ? history.filter((e) => e.seq > d.sequence) : [];
    if (events.length && events[0].seq !== d.sequence + 1) throw Error('Live history expired.');
    const { result, consumed } = verifyRun(d, body, events);
    if (events[consumed]?.observedAt < Date.now() - 8000)
      throw Error('Live data was missed during this run.');
    const name =
      typeof body.name === 'string'
        ? body.name
            .trim()
            .slice(0, 22)
            .replace(/[\u0000-\u001f\u007f]/g, '')
        : '';
    const row = {
      id,
      name: name || 'Guest miner',
      mode: d.mode,
      day: d.day,
      epoch: run.epoch,
      challenge: d.recording?.id,
      score: result.score,
      rows: result.rows,
      level: result.level,
      fill: result.fill,
      at: Date.now(),
    };
    const updated = [...scores.filter((r) => r.at >= Date.now() - DAY * 90), row];
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(updated), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    scores = updated;
    run.receipt = {
      entry: row,
      rank: list(d.mode, d.day, run.epoch).findIndex((item) => item.id === id) + 1,
    };
    return run.receipt;
  }

  function list(scope, day, epoch) {
    const cutoff = Date.now() - DAY * 90;
    return scores.concat(readScores(earlierScoresFile))
      .filter((row) => row.at >= cutoff)
      .filter((row) =>
        scope === 'epoch'
          ? row.mode === 'live' && row.epoch === epoch
          : row.mode === scope && row.day === day,
      )
      .sort((a, b) => b.score - a.score || b.rows - a.rows || a.at - b.at);
  }
  return { create, finish, list, close: unsubscribe };
}
