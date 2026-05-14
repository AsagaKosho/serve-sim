#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const pkg = JSON.parse(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"),
    "utf8",
  ),
) as { version: string };
import {
  button,
  isServerRunning,
  listBootedDevices,
  listStreams,
  memoryWarning,
  openUrl,
  rotate,
  screenshot,
  startServer,
  stopServer,
  swipe,
  tap,
  type ButtonName,
  type Orientation,
} from "./sim.js";
import { registerAppsTools } from "./tools/apps.js";
import { registerCameraTools } from "./tools/camera.js";
import { registerExtrasTools } from "./tools/extras.js";
import { registerSystemTools } from "./tools/system.js";

const server = new McpServer({
  name: "serve-sim-mcp",
  version: pkg.version,
});

const udid = z
  .string()
  .optional()
  .describe(
    "Simulator UDID. Omit when only one simulator is booted. Use sim_list_devices to find UDIDs.",
  );

const okText = (msg: string) => ({
  content: [{ type: "text" as const, text: msg }],
});

const errText = (msg: string) => ({
  isError: true,
  content: [{ type: "text" as const, text: msg }],
});

server.registerTool(
  "sim_list_devices",
  {
    title: "List booted simulators",
    description:
      "Return UDID, name, and runtime for every currently-booted iOS simulator. Run this first when multiple simulators may be active.",
    inputSchema: {},
  },
  async () => {
    const r = await listBootedDevices();
    if (!r.ok) return errText(r.error);
    if (r.value.length === 0) return okText("No booted simulators.");
    return okText(JSON.stringify(r.value, null, 2));
  },
);

server.registerTool(
  "sim_screenshot",
  {
    title: "Screenshot",
    description:
      "Capture the simulator screen as a PNG image. Returns the image inline so you can view the current state.",
    inputSchema: { udid },
  },
  async ({ udid }) => {
    const r = await screenshot(udid);
    if (!r.ok) return errText(r.error);
    return {
      content: [
        {
          type: "image" as const,
          data: r.value.base64,
          mimeType: "image/png",
        },
        { type: "text" as const, text: `Saved to ${r.value.path}` },
      ],
    };
  },
);

server.registerTool(
  "sim_tap",
  {
    title: "Tap",
    description:
      "Tap at normalized screen coordinates (x and y are 0..1, origin top-left). Prefer this over sim_gesture for single taps.",
    inputSchema: {
      x: z.number().min(0).max(1).describe("Normalized X (0..1)"),
      y: z.number().min(0).max(1).describe("Normalized Y (0..1)"),
      udid,
    },
  },
  async ({ x, y, udid }) => {
    const r = await tap(x, y, udid);
    return r.ok ? okText(`tap (${x}, ${y}) ok`) : errText(r.error);
  },
);

server.registerTool(
  "sim_swipe",
  {
    title: "Swipe",
    description:
      "Swipe between two normalized coordinates. Use for scrolling, dismissing, or dragging. Coordinates are 0..1.",
    inputSchema: {
      x1: z.number().min(0).max(1),
      y1: z.number().min(0).max(1),
      x2: z.number().min(0).max(1),
      y2: z.number().min(0).max(1),
      udid,
    },
  },
  async ({ x1, y1, x2, y2, udid }) => {
    const r = await swipe(x1, y1, x2, y2, udid);
    return r.ok ? okText(`swipe (${x1},${y1}) → (${x2},${y2}) ok`) : errText(r.error);
  },
);

server.registerTool(
  "sim_button",
  {
    title: "Press hardware button",
    description: "Press a hardware button (home, lock, side-button, siri, apple-pay, volume-up, volume-down).",
    inputSchema: {
      name: z.enum([
        "home",
        "lock",
        "side-button",
        "siri",
        "apple-pay",
        "volume-up",
        "volume-down",
      ]),
      udid,
    },
  },
  async ({ name, udid }) => {
    const r = await button(name as ButtonName, udid);
    return r.ok ? okText(`button ${name} ok`) : errText(r.error);
  },
);

server.registerTool(
  "sim_rotate",
  {
    title: "Rotate device",
    description: "Rotate the simulator to a given orientation.",
    inputSchema: {
      orientation: z.enum([
        "portrait",
        "portrait_upside_down",
        "landscape_left",
        "landscape_right",
      ]),
      udid,
    },
  },
  async ({ orientation, udid }) => {
    const r = await rotate(orientation as Orientation, udid);
    return r.ok ? okText(`rotate ${orientation} ok`) : errText(r.error);
  },
);

server.registerTool(
  "sim_open_url",
  {
    title: "Open URL / deep link",
    description:
      "Open a URL on the simulator (https://, app deep links, etc.). Faster than tapping through to a destination.",
    inputSchema: {
      url: z.string().url(),
      udid,
    },
  },
  async ({ url, udid }) => {
    const r = await openUrl(url, udid);
    return r.ok ? okText(`opened ${url}`) : errText(r.error);
  },
);

server.registerTool(
  "sim_memory_warning",
  {
    title: "Simulate memory warning",
    description: "Trigger a low-memory warning on the simulator. Useful for verifying memory-pressure handling.",
    inputSchema: { udid },
  },
  async ({ udid }) => {
    const r = await memoryWarning(udid);
    return r.ok ? okText("memory warning sent") : errText(r.error);
  },
);

server.registerTool(
  "sim_serve_start",
  {
    title: "Start serve-sim helper",
    description:
      "Start the serve-sim helper in detached mode. Required before sim_tap / sim_swipe / sim_button / sim_rotate. Operation tools auto-start the helper if needed, so calling this explicitly is optional.",
    inputSchema: {
      devices: z
        .array(z.string())
        .optional()
        .describe(
          "Device names or UDIDs to attach to. Omit to auto-detect all booted simulators.",
        ),
    },
  },
  async ({ devices }) => {
    const running = await isServerRunning();
    if (running) return okText("serve-sim already running");
    const r = await startServer(devices ?? []);
    if (!r.ok) return errText(r.error);
    return okText(JSON.stringify(r.value, null, 2));
  },
);

server.registerTool(
  "sim_serve_stop",
  {
    title: "Stop serve-sim helper",
    description: "Kill running serve-sim helpers. Omit `device` to stop all.",
    inputSchema: {
      device: z
        .string()
        .optional()
        .describe("Specific device name or UDID. Omit to stop all helpers."),
    },
  },
  async ({ device }) => {
    const r = await stopServer(device);
    return r.ok ? okText("serve-sim stopped") : errText(r.error);
  },
);

server.registerTool(
  "sim_serve_status",
  {
    title: "Check serve-sim status",
    description: "Returns true if at least one serve-sim helper is running.",
    inputSchema: {},
  },
  async () => okText(JSON.stringify({ running: await isServerRunning() })),
);

server.registerTool(
  "sim_list_streams",
  {
    title: "List serve-sim streams",
    description: "Show currently running serve-sim helpers / streams.",
    inputSchema: {},
  },
  async () => {
    const r = await listStreams();
    return r.ok ? okText(r.value || "(no streams)") : errText(r.error);
  },
);

registerAppsTools(server);
registerSystemTools(server);
registerCameraTools(server);
registerExtrasTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
