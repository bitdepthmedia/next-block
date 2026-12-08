import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRelay } from '../server/feed.mjs';

// Start a standalone recorder when a game relay is not already collecting local archives.
const output = process.argv[2] ? resolve(process.argv[2]) : null;
const relay = createRelay({
  onRecording(recording) {
    if (output) {
      mkdirSync(dirname(output), { recursive: true });
      const temp = output + '.' + process.pid + '.tmp';
      writeFileSync(temp, JSON.stringify(recording) + '\n');
      renameSync(temp, output);
    }
    console.log(
      'Recorded mainnet block ' +
        recording.provenance.blockHeight +
        ', ' +
        recording.events.length +
        ' events, ' +
        recording.durationMs +
        ' ms.',
    );
    relay.stop();
  },
  onError(error) {
    console.error(error.message);
  },
});
relay.subscribe((event) => {
  if (event.type === 'source') console.log('Source ' + event.provider + ' (' + event.mode + ')');
  if (event.type === 'block') console.log('Observed mainnet block ' + event.height);
});
process.on('SIGINT', () => relay.stop());
process.on('SIGTERM', () => relay.stop());
relay.start();
console.log('Waiting for a complete ten-minute window ending at a Bitcoin block.');
