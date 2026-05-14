import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { run, simctlTarget } from "../sim.js";
import { errText, okText, type Server } from "./_shared.js";

const privacyService = z.enum([
  "all",
  "calendar",
  "contacts-limited",
  "contacts",
  "location",
  "location-always",
  "photos-add",
  "photos",
  "media-library",
  "microphone",
  "motion",
  "reminders",
  "siri",
  "notifications",
  "camera",
  "homekit",
  "user-tracking",
]);

export function registerSystemTools(server: Server): void {
  server.registerTool(
    "sim_grant_permission",
    {
      title: "Grant privacy permission",
      description:
        "Grant a privacy permission (camera, photos, etc.) to a bundle without going through the system dialog.",
      inputSchema: {
        bundle_id: z.string(),
        service: privacyService,
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, service, udid }) => {
      const r = await run("xcrun", [
        "simctl",
        "privacy",
        simctlTarget(udid),
        "grant",
        service,
        bundle_id,
      ]);
      return r.ok ? okText(`granted ${service} to ${bundle_id}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_reset_permission",
    {
      title: "Reset privacy permission",
      description:
        "Reset a previously granted or denied privacy permission for a bundle so the next request shows the system dialog again.",
      inputSchema: {
        bundle_id: z.string(),
        service: privacyService,
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, service, udid }) => {
      const r = await run("xcrun", [
        "simctl",
        "privacy",
        simctlTarget(udid),
        "reset",
        service,
        bundle_id,
      ]);
      return r.ok ? okText(`reset ${service} for ${bundle_id}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_push",
    {
      title: "Send push notification",
      description:
        "Deliver an APNs push notification to a bundle by writing the payload to a temp .apns file and invoking simctl push.",
      inputSchema: {
        bundle_id: z.string(),
        payload: z.record(z.string(), z.unknown()),
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, payload, udid }) => {
      const dir = await mkdtemp(join(tmpdir(), "serve-sim-mcp-push-"));
      const file = join(dir, "payload.apns");
      try {
        await writeFile(file, JSON.stringify(payload), "utf8");
        const r = await run("xcrun", [
          "simctl",
          "push",
          simctlTarget(udid),
          bundle_id,
          file,
        ]);
        return r.ok ? okText(`push sent to ${bundle_id}`) : errText(r.error);
      } catch (e) {
        return errText(`Failed to send push: ${(e as Error).message}`);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  server.registerTool(
    "sim_status_bar",
    {
      title: "Override status bar",
      description:
        "Override status bar values (time, network, battery, etc.) for clean screenshots. At least one field must be provided.",
      inputSchema: {
        time: z.string().optional(),
        data_network: z
          .enum(["hide", "wifi", "3g", "4g", "lte", "lte-a", "lte+", "5g", "5g+", "5g-uwb", "5g-uc"])
          .optional(),
        wifi_mode: z.enum(["active", "searching", "failed", "hide"]).optional(),
        wifi_bars: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).optional(),
        cellular_mode: z.enum(["notSupported", "searching", "failed", "active"]).optional(),
        cellular_bars: z
          .union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
          .optional(),
        battery_state: z.enum(["charging", "charged", "discharging"]).optional(),
        battery_level: z.number().min(0).max(100).optional(),
        udid: z.string().optional(),
      },
    },
    async ({
      time,
      data_network,
      wifi_mode,
      wifi_bars,
      cellular_mode,
      cellular_bars,
      battery_state,
      battery_level,
      udid,
    }) => {
      const args = ["simctl", "status_bar", simctlTarget(udid), "override"];
      if (time !== undefined) args.push("--time", time);
      if (data_network !== undefined) args.push("--dataNetwork", data_network);
      if (wifi_mode !== undefined) args.push("--wifiMode", wifi_mode);
      if (wifi_bars !== undefined) args.push("--wifiBars", String(wifi_bars));
      if (cellular_mode !== undefined) args.push("--cellularMode", cellular_mode);
      if (cellular_bars !== undefined) args.push("--cellularBars", String(cellular_bars));
      if (battery_state !== undefined) args.push("--batteryState", battery_state);
      if (battery_level !== undefined) args.push("--batteryLevel", String(battery_level));

      if (args.length === 4) {
        return errText("sim_status_bar requires at least one override field to be set.");
      }

      const r = await run("xcrun", args);
      return r.ok ? okText("status bar overridden") : errText(r.error);
    },
  );

  server.registerTool(
    "sim_status_bar_clear",
    {
      title: "Clear status bar overrides",
      description: "Remove any status bar overrides previously set via sim_status_bar.",
      inputSchema: {
        udid: z.string().optional(),
      },
    },
    async ({ udid }) => {
      const r = await run("xcrun", ["simctl", "status_bar", simctlTarget(udid), "clear"]);
      return r.ok ? okText("status bar cleared") : errText(r.error);
    },
  );

  server.registerTool(
    "sim_add_media",
    {
      title: "Add media to library",
      description:
        "Add photos or videos at the given absolute paths to the simulator's photo library.",
      inputSchema: {
        paths: z.array(z.string()).min(1),
        udid: z.string().optional(),
      },
    },
    async ({ paths, udid }) => {
      const r = await run("xcrun", ["simctl", "addmedia", simctlTarget(udid), ...paths]);
      return r.ok ? okText(`added ${paths.length} item(s)`) : errText(r.error);
    },
  );
}
