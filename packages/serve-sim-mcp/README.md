# @asagakosho/serve-sim-mcp

MCP server that exposes [`serve-sim`](../serve-sim) as agent-callable tools, so LLMs (Claude Code, Claude Desktop, Cursor, etc.) can drive an iOS Simulator with structured tool calls instead of free-form shell commands.

> Not affiliated with the upstream — this is a thin wrapper that shells out to the `serve-sim` CLI and `xcrun simctl`.

## Why

- LLMs are bad at writing gesture JSON by hand. This package exposes high-level intents (`sim_tap`, `sim_swipe`, `sim_button`) so the agent never sees raw protocol details.
- Screenshots come back inline as image content, making the screenshot → reason → act loop trivial.
- Multi-device handling is uniform: every tool takes an optional `udid`.

## Install / run

Requires macOS with Xcode command-line tools (`xcrun simctl`) and Node.js 18+.
`serve-sim` itself is pulled in as a dependency — no separate install needed.

### Claude Code / Claude Desktop / Cursor

Drop this into your client's MCP config (`.mcp.json` for Claude Code):

```jsonc
{
  "mcpServers": {
    "serve-sim": {
      "command": "npx",
      "args": ["-y", "@asagakosho/serve-sim-mcp"]
    }
  }
}
```

That's it — first run downloads the package, subsequent runs are cached. Restart the client so it picks up the new server.

### Manual / global install

```sh
npm install -g @asagakosho/serve-sim-mcp
serve-sim-mcp   # speaks MCP over stdio
```

## Tools

| Tool | What it does |
| --- | --- |
| `sim_list_devices` | List booted simulators (UDID, name, runtime) |
| `sim_screenshot` | Capture PNG, returned inline as image content |
| `sim_tap` | Tap at normalized (0..1) coords |
| `sim_swipe` | Swipe between two normalized coords |
| `sim_button` | Press home / lock / side-button / siri / apple-pay / volume-up / volume-down |
| `sim_rotate` | Rotate to portrait / landscape variants |
| `sim_open_url` | Open URL or deep link (wraps `simctl openurl`) |
| `sim_memory_warning` | Trigger a low-memory warning |
| `sim_serve_start` | Start the serve-sim helper (`--detach`). Optional — operation tools auto-start if needed. |
| `sim_serve_stop` | Kill the serve-sim helper(s) |
| `sim_serve_status` | `{ running: bool }` |
| `sim_list_streams` | Raw `serve-sim --list` output |

All tools accept an optional `udid` — omit when only one simulator is booted.

## Recommended agent loop

1. `sim_list_devices` once at start (or rely on auto-detect with a single booted device).
2. `sim_screenshot` to see current state.
3. Decide next action; call `sim_tap` / `sim_swipe` / `sim_open_url`.
4. Wait a moment (animations), then go back to step 2.

## Env

| Var | Default | Purpose |
| --- | --- | --- |
| `SERVE_SIM_BIN` | `serve-sim` | Override path to the `serve-sim` binary (e.g. when using a local checkout) |

## License

Apache-2.0
