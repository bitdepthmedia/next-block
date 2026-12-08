# Quick reference

| Task | Command |
| --- | --- |
| Install the pinned project dependencies | `npm ci` |
| Start the local dev server and feed relay | `npm run dev` |
| Build and prepare offline playback | `npm run build` |
| Serve the built game and rankings | `npm start` |
| Run the automated checks | `npm test` |
| Record a fresh ten-minute slice | `node scripts/record-feed.mjs /tmp/next-block-recording.json` |

The recorder waits until it has seen a full ten minutes followed by a real mined block. The relay also archives complete windows for future Daily challenges. The bundled recording at `public/data/practice.json` includes the mainnet block hash, UTC bounds, observed transactions, timestamped feed events and the exact closing intersection. The chosen UTC Daily challenge is immutable for all players on a relay.

The built client works offline after the service worker finishes its first cache install. Use Practice when disconnected. A cached Daily challenge for the current UTC date can also be replayed locally.

## Configuration

| Environment variable | Use |
| --- | --- |
| `HOST` | Local listening address, default `127.0.0.1` |
| `PORT` | Browser and relay HTTP port, default `4181` |
| `NEXT_BLOCK_DATA` | Local directory for standings and recorded challenges, default `.local` |
| `BITBLOCK_MEMPOOL_API` | Override the primary compatible REST base including `/api` |
| `BITBLOCK_MEMPOOL_WS` | Override the primary WebSocket URL including `/api/v1/ws` |

Use the Settings panel for graphics accessibility, audio, score name and optional USD display. The Field guide explains how each input and fee tier works. On a phone the mode heading opens the mode selector.
