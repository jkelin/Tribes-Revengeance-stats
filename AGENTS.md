# Tribes Revengeance stats

Stats website for Tribes: Vengeance. Bun, Express, Handlebars, MongoDB, InfluxDB, Redis.

- Run `just` to list all commands. Before handover: `just check` and `just test`.
- Use `bun` for packages and scripts. Never add yarn or npm lockfiles.
- Format with prettier and lint with tslint. Do not reformat existing files. TypeScript stays at 5, because tslint does not support newer versions.
- The app runs from `dist/`, compiled by `tsc`.
- Tests live in `test/`, outside the `tsc` build. They run the built app against the databases from `docker-compose.yml` and wipe the ones that end in `_test`.
- `test/__snapshots__` locks the HTML of every page. Review the diff after `just test-update`.
- Never commit `ipcounts.json`. `script:recalculate_identities` writes it to the project root, and it holds player IP addresses.
- Keep `mongoose` at 7. Newer versions do not connect to MongoDB 3.6, which production uses.
- Keep `allowEIO3` in `src/socketio.ts`. The published browser extension uses a Socket.IO 2 client.
- `just audit` must be clean. It ignores one MongoDB driver advisory that only affects `mongodb+srv://`, which `src/db.ts` rejects.
- `src/masterServer.ts` is written from the public domain Sapphire II cipher. Do not copy code from the GPL decoder in `tribes-vengeance-master-server`.
