import { z } from "zod";
import { SERVE_SIM_BIN, run, udidArgs } from "../sim.js";
import { errText, okText, type Server } from "./_shared.js";

const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("placeholder") }),
  z.object({
    kind: z.literal("file"),
    path: z.string().describe("Absolute path to an image or video file."),
  }),
  z.object({
    kind: z.literal("webcam"),
    name: z
      .string()
      .optional()
      .describe("Optional host webcam name. Defaults to built-in front camera."),
  }),
]);

type CameraSource = z.infer<typeof sourceSchema>;

function injectSourceArgs(source: CameraSource): string[] {
  switch (source.kind) {
    case "placeholder":
      return [];
    case "file":
      return ["--file", source.path];
    case "webcam":
      return source.name ? ["--webcam", source.name] : ["--webcam"];
  }
}

function switchTargetArgs(source: CameraSource): string[] {
  switch (source.kind) {
    case "placeholder":
      return ["placeholder"];
    case "file":
      return [source.path];
    case "webcam":
      return source.name ? ["webcam", source.name] : ["webcam"];
  }
}

export function registerCameraTools(server: Server): void {
  server.registerTool(
    "sim_camera_inject",
    {
      title: "Inject synthetic camera feed",
      description:
        "Inject a synthetic camera feed into an app and (re)launch it. The source can be a built-in placeholder pattern, a local image/video file, or a live host webcam. Optionally override preview-layer mirroring.",
      inputSchema: {
        bundle_id: z
          .string()
          .describe("Bundle identifier of the app to launch with the injected feed."),
        source: sourceSchema.describe(
          "Camera source. kind='placeholder' uses the built-in test pattern; kind='file' requires an absolute `path` to an image or video; kind='webcam' uses a live host camera with optional `name`.",
        ),
        mirror: z
          .enum(["auto", "on", "off"])
          .optional()
          .describe("Override the preview-layer mirror mode."),
        udid: z.string().optional(),
      },
    },
    async ({ bundle_id, source, mirror, udid }) => {
      const args = [
        "camera",
        bundle_id,
        ...udidArgs(udid),
        ...injectSourceArgs(source),
      ];
      if (mirror) args.push("--mirror", mirror);
      const r = await run(SERVE_SIM_BIN, args);
      return r.ok
        ? okText(r.value.stdout.trim() || `injected camera into ${bundle_id}`)
        : errText(r.error);
    },
  );

  server.registerTool(
    "sim_camera_switch",
    {
      title: "Hot-swap camera source",
      description:
        "Hot-swap the running camera helper's source without relaunching the app. Use kind='placeholder' for the test pattern, kind='file' to play an image/video path, or kind='webcam' to switch to a host camera (optionally by name).",
      inputSchema: {
        source: sourceSchema.describe(
          "New camera source. For files, the CLI auto-detects type from the path.",
        ),
        udid: z.string().optional(),
      },
    },
    async ({ source, udid }) => {
      const r = await run(SERVE_SIM_BIN, [
        "camera",
        "switch",
        ...switchTargetArgs(source),
        ...udidArgs(udid),
      ]);
      return r.ok
        ? okText(r.value.stdout.trim() || `switched to ${source.kind}`)
        : errText(r.error);
    },
  );

  server.registerTool(
    "sim_camera_mirror",
    {
      title: "Camera mirror mode",
      description:
        "Hot-swap the camera preview-layer mirror mode. 'auto' mirrors only the front-facing webcam, 'on' always mirrors, 'off' never mirrors.",
      inputSchema: {
        mode: z.enum(["auto", "on", "off"]),
        udid: z.string().optional(),
      },
    },
    async ({ mode, udid }) => {
      const r = await run(SERVE_SIM_BIN, [
        "camera",
        "mirror",
        mode,
        ...udidArgs(udid),
      ]);
      return r.ok ? okText(`mirror ${mode}`) : errText(r.error);
    },
  );

  server.registerTool(
    "sim_camera_status",
    {
      title: "Camera helper status",
      description:
        "Return the running camera helper's state as pretty-printed JSON (source kind, mirror mode, attached device, etc.).",
      inputSchema: {
        udid: z.string().optional(),
      },
    },
    async ({ udid }) => {
      const r = await run(SERVE_SIM_BIN, [
        "camera",
        "status",
        ...udidArgs(udid),
      ]);
      if (!r.ok) return errText(r.error);
      const raw = r.value.stdout.trim();
      try {
        return okText(JSON.stringify(JSON.parse(raw), null, 2));
      } catch {
        return okText(raw);
      }
    },
  );

  server.registerTool(
    "sim_camera_list_webcams",
    {
      title: "List host webcams",
      description:
        "List the host's available camera devices (names usable as the `name` for a webcam source).",
      inputSchema: {},
    },
    async () => {
      const r = await run(SERVE_SIM_BIN, ["camera", "--list-webcams"]);
      return r.ok ? okText(r.value.stdout.trim() || "(no webcams)") : errText(r.error);
    },
  );

  server.registerTool(
    "sim_camera_stop",
    {
      title: "Stop camera helper",
      description: "Stop the running camera helper / webcam capture on the simulator.",
      inputSchema: {
        udid: z.string().optional(),
      },
    },
    async ({ udid }) => {
      const r = await run(SERVE_SIM_BIN, [
        "camera",
        "--stop-webcam",
        ...udidArgs(udid),
      ]);
      return r.ok ? okText(r.value.stdout.trim() || "stopped") : errText(r.error);
    },
  );
}
