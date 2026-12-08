# Next Block

Follow Nate’s standing instructions. Work in this single-app project with Node 24 and the local lockfile or Docker. Keep game rules in `src/game/`, browser presentation in `src/`, and mainnet adapters in `server/providers/`.

- Preserve the meaning of every live label, fee rate, transaction ID and block link. Test fixtures belong in tests and the explicitly marked simulator.
- Run the relevant `node --test` tests and exercise changes through the game. Rebuild the offline client after changing code, assets or the bundled recording.
- Keep shared Daily input replay deterministic. Both browser and relay verification use `src/timeline.js`.
- Update the related operating notes under `docs/` when changing setup, storage or provider behavior. Use local dependencies and keep user data out of source control.
