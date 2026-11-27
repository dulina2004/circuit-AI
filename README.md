# CircuitAI
![alt text](ss.jpeg)
Build editable Arduino circuits in Autodesk Tinkercad® from a plain-language prompt. CircuitAI runs locally and uses Gemini to generate and check the wiring and sketch before building the circuit in your signed-in Chrome session.

[Quick start](#quick-start) · [Example prompts](#example-prompts) · [Codex and Claude Code](#codex-and-claude-code) · [Troubleshooting](#troubleshooting) · [Credits and licensing](#credits-and-licensing)

## Quick start

**You’ll need** Node.js 24 LTS, npm, Google Chrome, a Tinkercad account, and a Gemini API key. [Get a Gemini API key in Google AI Studio](https://aistudio.google.com/apikey)

1. Clone or download the repository, then install dependencies from its root.

   ```sh
   npm ci
   ```

2. Copy `.env.example` to `.env`. In PowerShell, run `Copy-Item .env.example .env`. In Bash or Zsh, run `cp .env.example .env`. Set your own key in `.env`.

   ```dotenv
   GEMINI_API_KEY=your_google_ai_studio_key
   ```

   Leave `GEMINI_MODEL` blank for automatic model selection. You can choose a model later in **Settings**.

3. Build and start CircuitAI.

   ```sh
   npm run build
   npm start
   ```

4. Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)**. Go to **Settings → Open Chrome to sign in** and complete the Tinkercad sign-in.
5. Select **New Circuit**, enter a prompt, and click **Generate circuit**. Keep **Auto-repair** enabled on your first run.

## Example prompts

Start with a single LED:

> Build an Arduino Uno circuit with an external green LED. Connect D13 through a 220 Ω resistor to the anode and connect the cathode to GND. Keep it on for one second and off for one second, repeatedly. Run a simulation and check that the LED changes state.

Try a circuit with an analog input:

> Build an Arduino Uno street light with a photoresistor, a 10 kΩ resistor, and a yellow LED. Connect the photoresistor between 5 V and the divider midpoint, and the 10 kΩ resistor between that midpoint and GND. Connect A0 only to the midpoint. Connect D9 through a 220 Ω resistor to the LED anode and wire the cathode to GND. Turn the LED on below an A0 reading of 400 and off above 500. Print the ADC reading and LED state every 250 ms.

For more examples, see the [prompt template and circuit recipes](docs/prompts.md) or browse the [supported component catalog](docs/parts.md).

## Results and project history

- **Open in Tinkercad** opens the editable project in your account. Use Tinkercad’s own sharing controls to invite others or change visibility.
- **Arduino Code** and **JSON** show the generated files and let you download them.
- **Simulation** shows observed behavior, when available. CircuitAI reports save verification separately from simulation results.
- **Project History** keeps previous prompts, editor links, validation issues, and job logs. If a job fails after creating a design, its editor URL can still be available. A retry starts a new project.

History is stored in `data/circuitai.sqlite` by default. Generated specifications and screenshots go in `generated/`.

## Codex and Claude Code

Keep the web app running. The local MCP bridge lets both clients submit jobs to the same queue and read their results.

- **Codex:** Register the compiled bridge from your checkout with `codex mcp add circuitai -- node <absolute-path-to-dist/app/mcp.js>`. The setup guide has copyable PowerShell and Bash commands.
- **Claude Code:** Run `claude` from the repository root after building. Approve the included `circuitai` project server if prompted and verify the connection with `/mcp`.

See the [MCP setup guide](docs/circuitai-mcp.md) for exact commands, custom ports, and a sample request. The [upstream MCP guide](docs/mcp.md) covers direct editor tools.

## Configuration

See [.env.example](.env.example) for the full template.

| Setting | Default or behavior |
| --- | --- |
| `GEMINI_API_KEY` | Required. Kept in the local server environment. |
| `GEMINI_MODEL` | Automatic when blank. A model saved in Settings takes precedence. |
| `GEMINI_FALLBACK_MODELS` | Optional list of up to two comma-separated Gemini model IDs. |
| `GEMINI_TEMPERATURE` | Uses the model default when blank. |
| `HOST` and `PORT` | Loopback address and port, defaulting to `127.0.0.1:3000`. |
| `MAX_GENERATION_ATTEMPTS` and `MAX_BUILD_ATTEMPTS` | Default to three generation attempts and two editor builds. |
| `SIMULATION_ENABLED` | Enables the simulator option. |
| `DATA_DIR` and `GENERATED_DIR` | Local storage paths for history and generated artifacts. |

Automatic mode discovers Gemini text models and tries a shortlist. Your API project needs access and available quota. [Gemini model catalog](https://aistudio.google.com/docs/models)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Gemini is unconfigured or rejected the key | Confirm `GEMINI_API_KEY` is in `.env`, then restart the app. Clear the model field in Settings to enable automatic selection. |
| Gemini returned HTTP 429 or 503 | Check quota for 429. Retry later for 503 or try another Gemini model. |
| Chrome profile is locked | Close other CircuitAI or direct MCP processes using the same profile. |
| A job failed validation | Open **Project History → Overview** to see the specific issue. A prompt that names the pins, resistor values, and expected behavior gives Gemini more to work with. |
| The editor timed out while saving | Check the job’s editor link, if present, before retrying to avoid creating a duplicate project. |

See the [troubleshooting guide](docs/troubleshooting.md) for more details.

## Development

```sh
npm run dev
npm run lint
npm test
npm run build
```

Run `npm run test:frontend` after a build for the mocked headless Chrome test. `npm run smoke:app -- --live` requires a running app, Gemini credentials, and a signed-in Tinkercad profile. It creates a cloud design.

**How it works:** The React dashboard and local MCP bridge submit jobs to an Express API. One worker manages Gemini generation, local validation, and Playwright editor actions. SQLite stores job state and history. See [implementation notes](IMPLEMENTATION.md) and the [circuit specification](docs/circuit-spec.md).

**Local use:** CircuitAI listens on loopback and sends prompts and repair context to Gemini. Keep `.env`, the Chrome profile, SQLite history, and generated files private. The automation relies on Tinkercad editor internals, which may change. Circuit validation and simulation are intended for virtual prototyping and have limited coverage.

## Credits and licensing

**Azamat Medenov** created the original MCP server and Tinkercad browser automation that CircuitAI builds on. [Original GitHub repository](https://github.com/netchuu/tinkercad-circuits-mcp)

**dulina2004** maintains this modified and enhanced fork. The fork adds the CircuitAI dashboard, Gemini-powered circuit generation and validation, persistent job history, and an MCP bridge that lets Codex and Claude Code use the app’s job queue.

CircuitAI is distributed under the [MIT License](LICENSE). Keep the copyright and permission notices with copies or substantial portions of the software. [Upstream license](https://github.com/netchuu/tinkercad-circuits-mcp/blob/main/LICENSE)

Third-party packages retain their own licenses. The frontend build includes [third-party notices](frontend/public/third-party-notices.txt) for its bundled code and icons.

Tinkercad® is a registered trademark of Autodesk, Inc. Autodesk’s terms and trademark guidelines apply separately to the service and branding. [Tinkercad Terms of Service](https://www.autodesk.com/company/legal-notices-trademarks/terms-of-service-autodesk360-web-services/terms-of-service-for-tinkercad) · [Autodesk trademark guidelines](https://www.autodesk.com/company/legal-notices-trademarks/trademarks/guidelines-for-use)
