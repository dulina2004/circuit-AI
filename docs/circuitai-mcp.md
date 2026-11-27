# Connect CircuitAI to Codex or Claude Code

CircuitAI's MCP bridge sends requests to the local web app. Jobs from both clients appear in **Project History**, use the same Gemini configuration, and go through the same single-worker Tinkercad queue.

## Prerequisites

1. Follow the [CircuitAI quick start](../README.md#quick-start) to install dependencies, configure Gemini, and build.
2. Start the app with `npm start` and keep it running.
3. Open **Settings** in CircuitAI and sign in to Tinkercad through Chrome.

The clients launch the bridge over stdio. Keep the Gemini key in the app's local `.env`.

## Codex

From the repository root in PowerShell:

```powershell
$entry = (Resolve-Path .\dist\app\mcp.js).Path
codex mcp add circuitai -- node $entry
codex mcp list
```

From Bash or Zsh:

```bash
codex mcp add circuitai -- node "$(pwd)/dist/app/mcp.js"
codex mcp list
```

Start a new Codex session after registration. The absolute path allows the bridge to run from another working directory. See [Codex MCP configuration](https://developers.openai.com/codex/mcp).

## Claude Code

Run `claude` from the repository root after building. The checked-in [project configuration](../.mcp.json) declares the `circuitai` server. Approve the project server if Claude Code prompts for trust, then use `/mcp` to check its connection.

For access from other projects, register it with user scope from this checkout:

```powershell
$entry = (Resolve-Path .\dist\app\mcp.js).Path
claude mcp add --scope user --transport stdio circuitai -- node $entry
claude mcp list
```

In Bash or Zsh, substitute `"$(pwd)/dist/app/mcp.js"` for `$entry`. See [Claude Code MCP configuration](https://code.claude.com/docs/en/mcp).

## Use the connection

Try this in either client:

> Check CircuitAI’s status. Use CircuitAI to create an Arduino Uno circuit with an external green LED blinking on D13. Connect D13 through a 220 Ω resistor to the anode and connect the cathode to ground. Enable simulation. Track the returned job ID until the job finishes and give me the actual Tinkercad editor link and simulation result.

| Tool | What it does |
| --- | --- |
| `circuitai_status` | Reports Gemini configuration and Tinkercad session status. |
| `circuitai_generate` | Queues a prompt and returns a job ID. Accepts optional `simulate` and `autoRepair` flags. |
| `circuitai_job` | Looks up that job's state, validation, simulation, and editor URL once available. |
| `circuitai_cancel` | Requests cancellation using the job ID. Any cloud design already created stays in the account. |

Jobs can take several minutes. The generate call returns immediately after queueing. Use the job ID or open **Project History** to see progress. A failed job can still contain an editor URL if Tinkercad created its project before the failure.

The bridge defaults to `http://127.0.0.1:3000`. If the web app uses another port, set the bridge process's `CIRCUITAI_URL` to that loopback origin. Codex can supply it with `--env CIRCUITAI_URL=http://127.0.0.1:3001` before the `--` separator. Claude Code accepts `--env` in the same position or an `env` object in `.mcp.json`.

The [original low-level MCP server](mcp.md) is available through `npm run mcp`. It controls Chrome directly. Close the web app before using that server with the same Chrome profile.
