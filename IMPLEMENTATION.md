# CircuitAI implementation

The existing MCP entry point remains independent. CircuitAI adds a loopback Express server, a React client, a single worker, and SQLite persistence. The worker first validates Gemini's structured response, then invokes the existing Playwright editor and simulation functions. Readback after a reload is required before recording a saved project.

## Checklist

- [x] Audit spec planning, editor operations, simulation and catalog.
- [x] Establish baseline build and 12 passing original tests.
- [x] Integrate structured Gemini generation, Zod validation, layout and electrical checks, and bounded repair.
- [x] Implement guarded editor creation, placement, wiring, sketch upload, save acknowledgement and readback.
- [x] Add persistent jobs, progress streaming, cancellation, restart recovery, settings, downloads and history.
- [x] Add the React dashboard and simulation observations.
- [x] Verify production and developer startup and exercise the frontend in headless Chrome against mocks.
- [x] Verify live Gemini generation and saved Tinkercad readback for a single-LED circuit.

## Implementation decisions

The worker serializes generation and all browser actions. Manual login runs exclusively against the same profile. A crashed or interrupted active job becomes failed on restart and preserves any recorded project link. Queued jobs remain eligible to run. Automatic build and simulation repairs reuse the captured project. An explicit history retry creates a separate job.

The workspace uses loopback binding, same-origin checks, safe artifact IDs, and request limits. Settings are local and non-secret. Tinkercad and Gemini credentials stay in the browser profile and process environment respectively. Simulations use the existing editor controls and measure supported LED, servo, and serial observations. The simulator clock distinguishes a running simulation from successful assertions.

The application checks the original schema and catalog, computes terminal placement from documented offsets, and connects terminal strips, rails, Arduino aliases, and explicit wires in a graph. It detects shorts, unsafe direct loads, selected missing power connections, and missing LED current-limiting resistors. The topology and code rules are conservative and incomplete. The engine remains authoritative about physical hole fit, and the Tinkercad simulator supplies runtime observations where available.

## Verification

- Original baseline TypeScript build and 12 repository tests passed. The original tsx launcher triggered a Windows sandbox account lookup error. Tests now compile with TypeScript and run with Node's test runner.
- The automated suite includes mocked Gemini responses, repair, timeouts and load limits, representative circuit validation, SQLite restart, API SSE and downloads, and an MCP stdio handshake with tool use.
- The production frontend was tested in headless Chrome against a mocked backend, including submission, the event timeline, results, download, history, model settings, theme and mobile layout.
- Both development and production servers served the health endpoint, a frontend deep link and its script entry. npm audit reported zero vulnerabilities.
- A live single-LED job created a Tinkercad editor link and passed saved-design readback. Its samples exposed a wall-clock timing mismatch, which is covered by a regression test for blink transitions. The separate-tab save-timeout recovery is covered by mocks. See [Development](README.md#development) for the opt-in acceptance test.

## Remaining scope

The app returns an owner editor URL and leaves invitation and public visibility changes to the owner. Simulation supports a bounded test plan and exposes observed results. There is no standalone Arduino compiler, full board collision model, or electrical safety guarantee. Tinkercad editor internals can change independently of this application.

The highest-value follow-up is a signed-in run of the smoke test and the representative circuit suite. The results can guide expansion of sensor controls, pin inference, and more reliable compiler and simulation diagnostic collection.
