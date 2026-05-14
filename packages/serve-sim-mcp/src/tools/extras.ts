import { z } from "zod";
import { run, runOp, simctlTarget, udidArgs } from "../sim.js";
import { errText, okText, type Server } from "./_shared.js";

// Owns: sim_long_press, sim_pinch, sim_gesture, sim_boot, sim_shutdown,
// sim_erase, sim_ca_debug, sim_type_text.

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

export function registerExtrasTools(server: Server): void {
  server.registerTool(
    "sim_long_press",
    {
      title: "Long press",
      description:
        "Press and hold at normalized (0..1) coordinates for `duration_ms` (default 1000ms, 100-10000). Useful for context menus, icon-jiggle mode, etc.",
      inputSchema: {
        x: z.number().min(0).max(1).describe("Normalized X (0..1) on the simulator screen."),
        y: z.number().min(0).max(1).describe("Normalized Y (0..1) on the simulator screen."),
        duration_ms: z
          .number()
          .int()
          .min(100)
          .max(10000)
          .optional()
          .describe("Hold time in milliseconds. Default 1000."),
        udid: z.string().optional(),
      },
    },
    async ({ x, y, duration_ms, udid }) => {
      // serve-sim's `gesture` CLI accepts a single touch event per invocation
      // (it JSON.parses into one {type,x,y} and sends one 0x03 WS message,
      // then closes the WebSocket ~50ms later). HID injection on the helper
      // side is stateless — it dispatches NSEventTypeLeftMouseDown / ...Up
      // without per-session tracking — so a `begin` from one CLI call and an
      // `end` from a later one produce a continuous touch on the simulator.
      // We rely on that: emit begin, sleep, emit end.
      const duration = duration_ms ?? 1000;
      const begin = await runOp([
        "gesture",
        JSON.stringify({ type: "begin", x, y }),
        ...udidArgs(udid),
      ]);
      if (!begin.ok) return errText(begin.error);
      await sleep(duration);
      const end = await runOp([
        "gesture",
        JSON.stringify({ type: "end", x, y }),
        ...udidArgs(udid),
      ]);
      return end.ok ? okText(`long pressed (${duration}ms)`) : errText(end.error);
    },
  );

  server.registerTool(
    "sim_pinch",
    {
      title: "Pinch / spread (not implemented)",
      description:
        "Pinch-zoom at a center point. NOTE: not yet implemented — multi-touch requires the WS_MSG_MULTI_TOUCH (0x05) frame on serve-sim, but the `serve-sim gesture` CLI only exposes single-touch begin/move/end events. Returns an error until a multi-touch CLI surface lands.",
      inputSchema: {
        center_x: z.number().min(0).max(1),
        center_y: z.number().min(0).max(1),
        scale: z
          .number()
          .positive()
          .describe("Scale factor. <1 pinches in, >1 spreads out (e.g. 0.5 or 2.0)."),
        udid: z.string().optional(),
      },
    },
    async () => {
      // TODO: implement once `serve-sim` exposes WS_MSG_MULTI_TOUCH (0x05) via
      // a CLI subcommand. The Swift HID injector already has sendMultiTouch
      // (HIDInjector.swift), but the gesture CLI only dispatches one
      // single-touch event per invocation, so we can't drive two fingers
      // synchronously from this wrapper. Stub registered so the tool is
      // discoverable and the gap is explicit to callers.
      return errText("sim_pinch not yet implemented — see TODO in src/tools/extras.ts");
    },
  );

  server.registerTool(
    "sim_gesture",
    {
      title: "Raw gesture event",
      description:
        "Escape hatch: send a raw gesture event object straight through to `serve-sim gesture`. The serve-sim CLI accepts a single touch event per call (`{type:\"begin\"|\"move\"|\"end\", x, y}` with normalized 0..1 coords). Pass an array of such objects and they'll each be dispatched in order. Use sim_tap / sim_swipe / sim_long_press first; reach for this only for unusual sequences.",
      inputSchema: {
        events: z
          .array(z.record(z.string(), z.unknown()))
          .min(1)
          .describe(
            "Ordered array of raw gesture event objects. Each is JSON.stringified and forwarded as its own `serve-sim gesture '<json>'` invocation.",
          ),
        udid: z.string().optional(),
      },
    },
    async ({ events, udid }) => {
      // The CLI sends one event per call (see serve-sim/src/index.ts gesture()).
      // We iterate so callers can express multi-step sequences without having
      // to chain N tool calls themselves.
      for (let i = 0; i < events.length; i++) {
        const r = await runOp([
          "gesture",
          JSON.stringify(events[i]),
          ...udidArgs(udid),
        ]);
        if (!r.ok) return errText(`event ${i} failed: ${r.error}`);
      }
      return okText(`sent ${events.length} gesture event(s)`);
    },
  );

  server.registerTool(
    "sim_boot",
    {
      title: "Boot simulator",
      description:
        "Boot a simulator. `device` is a UDID or a device name (e.g. 'iPhone 16 Pro'). No-op if the device is already booted.",
      inputSchema: {
        device: z.string().describe("UDID or device name to boot."),
      },
    },
    async ({ device }) => {
      const r = await run("xcrun", ["simctl", "boot", device]);
      return r.ok ? okText(`booted ${device}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_shutdown",
    {
      title: "Shutdown simulator",
      description:
        "Shut down a simulator. `device` is a UDID or device name; omit to shut down ALL booted simulators.",
      inputSchema: {
        device: z
          .string()
          .optional()
          .describe("UDID or device name. Omit to shut down all booted simulators."),
      },
    },
    async ({ device }) => {
      const target = device ?? "all";
      const r = await run("xcrun", ["simctl", "shutdown", target]);
      return r.ok ? okText(`shut down ${target}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_erase",
    {
      title: "Erase simulator (DESTRUCTIVE)",
      description:
        "DESTRUCTIVE: factory-reset a simulator, wiping all installed apps, settings, photos, keychain, and user data. The simulator must be shut down first (or pass a name/UDID and accept a transient error). `device` is required (no implicit 'all') to make accidental wipes harder.",
      inputSchema: {
        device: z
          .string()
          .describe("UDID or device name to erase. Required — this command is destructive."),
      },
    },
    async ({ device }) => {
      const r = await run("xcrun", ["simctl", "erase", device]);
      return r.ok ? okText(`erased ${device}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_ca_debug",
    {
      title: "CoreAnimation debug overlay",
      description:
        "Toggle a CoreAnimation debug overlay on the simulator. Options: 'blended' (color blended layers), 'copies' (color copied images), 'misaligned' (color misaligned images), 'offscreen' (color offscreen-rendered yellow), 'slow-animations' (slow animations 10x).",
      inputSchema: {
        option: z.enum(["blended", "copies", "misaligned", "offscreen", "slow-animations"]),
        enabled: z.boolean(),
        udid: z.string().optional(),
      },
    },
    async ({ option, enabled, udid }) => {
      const r = await runOp([
        "ca-debug",
        option,
        enabled ? "on" : "off",
        ...udidArgs(udid),
      ]);
      return r.ok
        ? okText(`ca-debug ${option} ${enabled ? "on" : "off"}`)
        : errText(r.error);
    },
  );

  server.registerTool(
    "sim_type_text",
    {
      title: "Type text into focused field",
      description:
        "Type `text` into whichever text field currently has focus in the Simulator app. Implementation uses osascript / System Events keystroke, so: (1) the Simulator app is activated and brought to the foreground before typing; (2) only ASCII characters reliably work — IME / non-ASCII / emoji may be dropped or mistranslated; (3) if multiple Simulator windows are open, the keystrokes go to whichever window has focus — the `udid` arg is best-effort and currently informational only.",
      inputSchema: {
        text: z.string().describe("Text to type. ASCII recommended."),
        udid: z
          .string()
          .optional()
          .describe("Informational; osascript can't target a specific simulator window."),
      },
    },
    async ({ text }) => {
      // AppleScript string escaping: backslash first, then double-quote.
      // Order matters — escaping " first would then re-escape the \ we just added.
      const escaped = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const r = await run("osascript", [
        "-e",
        'tell application "Simulator" to activate',
        "-e",
        `tell application "System Events" to keystroke "${escaped}"`,
      ]);
      return r.ok ? okText(`typed ${text.length} character(s)`) : errText(r.error);
    },
  );
}
