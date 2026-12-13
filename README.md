# Next Block

A browser arcade built from Bitcoin mainnet transactions. Pack rows on a 12 × 18 board, choose the best fee or fit from the tray, and watch real mined blocks remove their confirmed transactions. The board uses Three.js with WebGPU, WebGL 2 and Canvas fallbacks.

## Play locally

Use Node 24 and the project-local dependencies.

```sh
npm ci
npm run build
npm start
```

Open [the mining floor](http://127.0.0.1:4181). For live development, run `npm run dev` in place of the build and start commands. Run the automated checks with `npm test`.

The container build runs the same app and relay.

```sh
docker build -t next-block .
docker run --rm -p 127.0.0.1:4181:4181 -v next-block-data:/app/.local next-block
```

## Game modes

- **Live Mining** uses a shared relay and an exact transaction-ID intersection whenever a provider supplies a full confirmation list. The game labels an estimated sweep when the provider only supplies fee information. An upstream outage preserves the board and continues in unranked recorded Practice.
- **Daily Block** gives the UTC day a fixed ten-minute mainnet recording, a seed and a canonical deal order. It ends after its closing block. Earlier top-out also produces a result. Live standings run by UTC day and difficulty epoch. The relay verifies ranked scores by replaying the controls against its own data.
- **Practice** plays a real recording and recovers from top-out. After one online visit to the built game, the service worker caches the assets for offline play. Practice rounds can be replayed.
- **2-player online** is available in [BitBlock on Oora](https://oora.app/play/bitblock). Create a private room and send its invite link to a friend. Both players start on the same recording, with their own board and a live opponent score and level. A top-out or forfeit ends the match for both players. If both finish the recording, the higher wallet score wins and equal scores draw.

Move with the arrow keys, rotate with Up, X or Z, and hard-drop with Space. Choose a tray slot with 1–3. C swaps with the selected slot, or press C followed by a slot number. On touchscreens, drag to move, tap to rotate, swipe down to drop and hold a tray card to swap.

**Difficulty** uses a two-minute version of Bitcoin’s 2,016-block difficulty epoch. The counter above the grid starts at 2,016 and reaches 1,008 after one minute of active play. At zero, your next landing sets the new fall speed. An average of four seconds per piece adds 0.25× to the multiplier, and three seconds or faster adds 0.50×. A 4.5–5.5 second average holds steady. Slower play takes off up to 0.15×. The multiplier ranges from 0.75× to 2.50×. Network stats show Bitcoin’s own retarget progress.

**Wallet** holds the run’s score. Drops and packed rows earn points immediately. Cleared transaction cells accrue pending fees. When a block is mined, every pending sat converts to one wallet point, including fees gathered by that block’s sweep and cascade clears. A block payout receipt shows the fee deposit, sweep points, cascade points, subsidy and template bonus together with the opening and closing balances. The latest receipt stays beside the board, and the run results keep all receipts. A run that ends between blocks reports its unbanked fees separately.

**Field guide** contains controls, explainers and discoveries. **Settings → Feed simulator** replays the recording at adjustable speed and exercises block sweeps, replacements, linked pairs, difficulty changes and provider outages in a separate, visibly simulated run.

## Data and storage

The default relay reads mempool.space, the emzy, Bitaroo and mempool.ninja community instances, Blockstream and Blockchain.com. Blockchair and BlockCypher provide last-resort tip-height checks. It can connect to a self-hosted compatible backend. Individual transactions and mined blocks link to a public explorer. Game points and collected sats are virtual counters.

Scores and daily recordings stay with the relay in `.local/`. Preferences, transaction discoveries and personal results stay in the browser. Player names are optional. Separate relay instances have separate standings.

See the [technical guide](docs/README.md) for replay provenance, configuration and operating commands.
