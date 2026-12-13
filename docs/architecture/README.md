# Architecture

A single Node process serves static files, the Bitcoin relay, server-sent events, Daily assignments and standings. Vite middleware supplies the development client. The production server uses Node’s built-in HTTP, fetch, WebSocket and filesystem APIs.

**Feed.** One upstream provider streams to the relay for all connected players. Provider adapters normalize fractional fee rates, transaction flags, package relationships, difficulty and block observations. The relay tracks the last 500 sampled transactions, sequences updates, deduplicates blocks, recovers recent missed heights and filters mined transaction IDs against its issued ledger. The client can resume an interrupted SSE connection. A provider reports its capabilities, and the interface identifies recorded data and estimates.

**Rules.** The deterministic game core owns piece sampling, movement, locks, tray interaction, scoring, events, collection and results. The browser and score verifier share the input timeline. Live runs refer to the relay’s own ordered feed events by sequence number. The Daily dealer prices and orders pieces from the UTC challenge tape. A fast player waits for a transaction’s recorded arrival. Mined and replaced pieces retire from eligibility.

**Graphics and sound.** The board uses instanced beveled geometry, generated surface engravings, local lights, ghost geometry, impact effects and a timed block-confirmation sweep. The Three.js WebGPU renderer selects WebGL 2 when needed. A Canvas renderer preserves the same grid and controls on devices without either GPU path. Web Audio synthesizes the effects and ambient tones after a user gesture. The mining hall and fonts ship locally.

**Persistence.** The relay writes wallet scores atomically to `wallet-scores.json` and includes the previous ruleset’s `scores.json` in the 90-day standings. A run finishing on the earlier ruleset remains visible to the wallet leaderboard. Closing block recordings supply future UTC Daily challenges. A leaderboard ticket belongs to one local relay process and expires after two hours. Preferences, discoveries and local results use browser storage. Restarting the relay preserves stored results and challenges. Existing live run tickets belong to the earlier process and can finish locally.

**Endpoints.** `GET /api/feed` returns a snapshot. `GET /api/events` opens the stream. `GET /api/daily` returns the assigned recording. `POST /api/runs` opens a ranked run. `POST /api/runs/{id}/result` submits its timed input log for replay. `GET /api/leaderboard?scope=daily|live|epoch` reads standings.

**Online matches.** Oora enables the mode in its embedded client and hosts the invite and WebSocket endpoints. The browser and Worker run the same recorded market and seeded timeline. The Worker validates controls, derives the score and level for each seat, and sends both players one result. Online results stay in their room.
