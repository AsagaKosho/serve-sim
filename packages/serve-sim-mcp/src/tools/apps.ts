import { execa } from "execa";
import { z } from "zod";
import { run, simctlTarget } from "../sim.js";
import { errText, okText, type Server } from "./_shared.js";

const MAX_LOG_BYTES = 50 * 1024;

export function registerAppsTools(server: Server): void {
  server.registerTool(
    "sim_app_launch",
    {
      title: "Launch app",
      description:
        "Launch an installed app by its bundle id. Optionally pass command-line args or wait for a debugger to attach before main().",
      inputSchema: {
        bundle_id: z.string().describe("Bundle identifier, e.g. com.acme.MyApp"),
        args: z
          .array(z.string())
          .optional()
          .describe("Extra args forwarded to the app's process."),
        wait_for_debugger: z
          .boolean()
          .optional()
          .describe("Pause the app at launch until a debugger attaches."),
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, args, wait_for_debugger, udid }) => {
      const cli = ["simctl", "launch"];
      if (wait_for_debugger) cli.push("--wait-for-debugger");
      cli.push(simctlTarget(udid), bundle_id, ...(args ?? []));
      const r = await run("xcrun", cli);
      return r.ok ? okText(r.value.stdout.trim() || "launched") : errText(r.error);
    },
  );

  server.registerTool(
    "sim_app_terminate",
    {
      title: "Terminate app",
      description: "Terminate a running app on the simulator by bundle id.",
      inputSchema: {
        bundle_id: z.string().describe("Bundle identifier of the app to kill."),
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, udid }) => {
      const r = await run("xcrun", [
        "simctl",
        "terminate",
        simctlTarget(udid),
        bundle_id,
      ]);
      return r.ok ? okText(`terminated ${bundle_id}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_app_install",
    {
      title: "Install app",
      description:
        "Install an app bundle (.app directory) onto the simulator. `path` must be an absolute path to the .app bundle.",
      inputSchema: {
        path: z.string().describe("Absolute path to the .app bundle to install."),
        udid: z.string().optional(),
      },
    },
    async ({ path, udid }) => {
      const r = await run("xcrun", [
        "simctl",
        "install",
        simctlTarget(udid),
        path,
      ]);
      return r.ok ? okText(`installed ${path}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_app_uninstall",
    {
      title: "Uninstall app",
      description: "Uninstall an app from the simulator by bundle id.",
      inputSchema: {
        bundle_id: z.string().describe("Bundle identifier of the app to remove."),
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, udid }) => {
      const r = await run("xcrun", [
        "simctl",
        "uninstall",
        simctlTarget(udid),
        bundle_id,
      ]);
      return r.ok ? okText(`uninstalled ${bundle_id}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_app_container",
    {
      title: "Get app container path",
      description:
        "Resolve a filesystem path on the host for an installed app's container. `kind` selects which container: 'app' (the .app bundle), 'data' (the sandbox / Documents container), or 'groups' (app group containers).",
      inputSchema: {
        bundle_id: z.string().describe("Bundle identifier of the installed app."),
        kind: z
          .enum(["app", "data", "groups"])
          .optional()
          .describe("Container kind. Defaults to 'app'."),
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, kind, udid }) => {
      const r = await run("xcrun", [
        "simctl",
        "get_app_container",
        simctlTarget(udid),
        bundle_id,
        kind ?? "app",
      ]);
      return r.ok ? okText(r.value.stdout.trim()) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_log_stream",
    {
      title: "Stream device logs",
      description:
        "Capture the simulator's unified log for a bounded duration (default 5s, max 60s). Optionally filter with an NSPredicate, e.g. `subsystem == \"com.example\"` or `process == \"MyApp\"`. Output is truncated to the last ~50KB if it exceeds that.",
      inputSchema: {
        duration_ms: z
          .number()
          .int()
          .min(500)
          .max(60000)
          .optional()
          .describe("How long to capture, in milliseconds. Default 5000."),
        predicate: z
          .string()
          .optional()
          .describe("NSPredicate filter passed to `log stream --predicate`."),
        udid: z.string().optional(),
      },
    },
    async ({ duration_ms, predicate, udid }) => {
      const duration = duration_ms ?? 5000;
      const cli = [
        "simctl",
        "spawn",
        simctlTarget(udid),
        "log",
        "stream",
        "--style",
        "compact",
      ];
      if (predicate) cli.push("--predicate", predicate);

      const child = execa("xcrun", cli, { reject: false, buffer: false });
      const chunks: Buffer[] = [];
      let total = 0;
      child.stdout?.on("data", (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buf);
        total += buf.length;
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buf);
        total += buf.length;
      });

      await new Promise<void>((resolve) => setTimeout(resolve, duration));
      try {
        child.kill("SIGTERM");
      } catch {
        // already exited
      }
      // Drain remaining output before returning; ignore the rejection from the kill.
      try {
        await child;
      } catch {
        // expected when we kill the process
      }

      let out = Buffer.concat(chunks, total).toString("utf8");
      if (out.length > MAX_LOG_BYTES) {
        out = `[...truncated...]\n${out.slice(out.length - MAX_LOG_BYTES)}`;
      }
      return okText(out || "(no log output)");
    },
  );
}
