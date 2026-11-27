# Notes for coding agents

Working on this repo (not installing it? see the Setup section of README.md).

- CircuitAI uses `src/app/` for Express, Gemini, validation, the SQLite worker, and the Tinkercad adapter. The React app is in `frontend/`.
- Run `npm install`, `npm run build`, `npm test`, and `npm run lint`. `npm run test:frontend` uses headless Chrome and mocks after a build.
- `npm run dev` starts Express and Vite on the same loopback port. `npm start` serves the build. `npm run mcp` starts the original stdio server.
- Codex and Claude Code use the CircuitAI stdio bridge at `src/app/mcp.ts`. It calls the running app on loopback and shares its existing job queue. See `docs/circuitai-mcp.md`.
- `npm run smoke:app -- --live` requires a configured Gemini key and an authenticated Tinkercad profile. It creates a cloud design. Ask before running it.
- Keep Gemini responses as data. The app may build only inside the editor URL captured for the current job. Do not let status polling navigate the browser or allow simultaneous profile use.
- Keep `.env`, SQLite history, artifacts, and browser profiles out of Git.
- `npm run smoke` builds and simulates circuits in a real Tinkercad account. It needs a signed-in profile (`npm run login`, done by a person) and creates a design called "tinkercad-circuits-mcp smoke test". Do not run it without asking.
- `src/page.ts` runs inside the Tinkercad editor page. Each exported function is serialised on its own, so it cannot use imports or helpers from the module.
- After adding or changing a part in `src/catalog.ts`, run `npm run parts-doc`.
- docs/how-it-works.md explains the Tinkercad internals the code depends on.
