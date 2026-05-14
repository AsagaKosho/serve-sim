// Shared helpers for tool registrar modules.
// Each src/tools/<domain>.ts file exports a `register*Tools(server)` function
// that calls server.registerTool(...) for its domain.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Result } from "../sim.js";

export type Server = McpServer;

export const okText = (msg: string) => ({
  content: [{ type: "text" as const, text: msg }],
});

export const errText = (msg: string) => ({
  isError: true,
  content: [{ type: "text" as const, text: msg }],
});

export function toToolResult(r: Result, successMsg: string) {
  return r.ok ? okText(successMsg) : errText(r.error);
}
