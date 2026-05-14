import { execa, ExecaError } from "execa";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

export type Result<T = void> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function resolveServeSimBin(): string {
  if (process.env.SERVE_SIM_BIN) return process.env.SERVE_SIM_BIN;
  // Walk up from this file looking for `node_modules/serve-sim/package.json`.
  // Necessary because serve-sim's `exports` field hides package.json from
  // require.resolve(), and we want to work without serve-sim on PATH.
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 16; i++) {
    const candidate = join(dir, "node_modules", "serve-sim", "package.json");
    if (existsSync(candidate)) {
      try {
        const pkg = JSON.parse(readFileSync(candidate, "utf8")) as {
          bin?: string | Record<string, string>;
        };
        const binRel =
          typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.["serve-sim"];
        if (binRel) return resolvePath(dirname(candidate), binRel);
      } catch {
        // ignore and keep walking
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "serve-sim";
}

const SERVE_SIM_BIN = resolveServeSimBin();

export async function run(
  bin: string,
  args: string[],
  opts: { input?: string; timeoutMs?: number } = {},
): Promise<Result<{ stdout: string; stderr: string }>> {
  try {
    const { stdout, stderr } = await execa(bin, args, {
      reject: true,
      input: opts.input,
      timeout: opts.timeoutMs,
    });
    return { ok: true, value: { stdout, stderr } };
  } catch (e) {
    const err = e as ExecaError;
    const msg =
      err.shortMessage ?? err.message ?? `Failed to run ${bin} ${args.join(" ")}`;
    return { ok: false, error: `${msg}\n${err.stderr ?? ""}`.trim() };
  }
}

export const udidArgs = (udid?: string) => (udid ? ["-d", udid] : []);
export const simctlTarget = (udid?: string) => udid ?? "booted";
export { SERVE_SIM_BIN };

const NO_SERVER_PATTERN = /No serve-sim server running/i;

async function isServerRunning(): Promise<boolean> {
  const r = await run(SERVE_SIM_BIN, ["--list"]);
  if (!r.ok) return false;
  const out = r.value.stdout.trim();
  if (!out) return false;
  for (const line of out.split("\n")) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.running) return true;
    } catch {
      // ignore non-JSON lines
    }
  }
  return false;
}

export async function startServer(
  devices: string[] = [],
): Promise<Result<unknown>> {
  const r = await run(SERVE_SIM_BIN, ["--detach", ...devices]);
  if (!r.ok) return r;
  try {
    const lines = r.value.stdout.trim().split("\n").filter(Boolean);
    const parsed = lines.map((l) => JSON.parse(l));
    return { ok: true, value: parsed.length === 1 ? parsed[0] : parsed };
  } catch {
    return { ok: true, value: r.value.stdout };
  }
}

export async function stopServer(device?: string): Promise<Result> {
  const args = ["--kill"];
  if (device) args.push(device);
  const r = await run(SERVE_SIM_BIN, args);
  return r.ok ? { ok: true, value: undefined } : r;
}

export async function runOp(args: string[]): Promise<Result> {
  let r = await run(SERVE_SIM_BIN, args);
  if (!r.ok && NO_SERVER_PATTERN.test(r.error)) {
    const start = await startServer();
    if (!start.ok) return start;
    r = await run(SERVE_SIM_BIN, args);
  }
  return r.ok ? { ok: true, value: undefined } : r;
}

export async function listBootedDevices(): Promise<
  Result<Array<{ udid: string; name: string; runtime: string }>>
> {
  const r = await run("xcrun", ["simctl", "list", "-j", "devices", "booted"]);
  if (!r.ok) return r;
  try {
    const parsed = JSON.parse(r.value.stdout) as {
      devices: Record<string, Array<{ udid: string; name: string; state: string }>>;
    };
    const out: Array<{ udid: string; name: string; runtime: string }> = [];
    for (const [runtime, devices] of Object.entries(parsed.devices)) {
      for (const d of devices) {
        if (d.state === "Booted") {
          out.push({ udid: d.udid, name: d.name, runtime });
        }
      }
    }
    return { ok: true, value: out };
  } catch (e) {
    return { ok: false, error: `Failed to parse simctl output: ${(e as Error).message}` };
  }
}

export async function screenshot(udid?: string): Promise<Result<{ base64: string; path: string }>> {
  const target = udid ?? "booted";
  const dir = await mkdtemp(join(tmpdir(), "serve-sim-mcp-"));
  const path = join(dir, "sim.png");
  const r = await run("xcrun", ["simctl", "io", target, "screenshot", path]);
  if (!r.ok) {
    await rm(dir, { recursive: true, force: true });
    return r;
  }
  try {
    const buf = await readFile(path);
    return { ok: true, value: { base64: buf.toString("base64"), path } };
  } catch (e) {
    return { ok: false, error: `Failed to read screenshot: ${(e as Error).message}` };
  }
}

export async function tap(
  x: number,
  y: number,
  udid?: string,
): Promise<Result> {
  if (!(x >= 0 && x <= 1) || !(y >= 0 && y <= 1)) {
    return {
      ok: false,
      error: `tap coords must be normalized 0..1, got x=${x} y=${y}`,
    };
  }
  return runOp(["tap", String(x), String(y), ...udidArgs(udid)]);
}

export async function swipe(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  udid?: string,
  durationMs = 300,
): Promise<Result> {
  for (const v of [x1, y1, x2, y2]) {
    if (!(v >= 0 && v <= 1)) {
      return { ok: false, error: `swipe coords must be normalized 0..1, got ${v}` };
    }
  }
  const steps = 10;
  const json = [
    { type: "begin", x: x1, y: y1 },
    ...Array.from({ length: steps }, (_, i) => {
      const t = (i + 1) / steps;
      return { type: "move", x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t };
    }),
    { type: "end", x: x2, y: y2 },
  ];
  const r = await runOp(["gesture", JSON.stringify(json), ...udidArgs(udid)]);
  if (!r.ok) return r;
  if (durationMs > 0) await new Promise((res) => setTimeout(res, durationMs));
  return { ok: true, value: undefined };
}

export type ButtonName =
  | "home"
  | "lock"
  | "side-button"
  | "siri"
  | "apple-pay"
  | "volume-up"
  | "volume-down";

export async function button(name: ButtonName, udid?: string): Promise<Result> {
  return runOp(["button", name, ...udidArgs(udid)]);
}

export type Orientation =
  | "portrait"
  | "portrait_upside_down"
  | "landscape_left"
  | "landscape_right";

export async function rotate(o: Orientation, udid?: string): Promise<Result> {
  return runOp(["rotate", o, ...udidArgs(udid)]);
}

export async function openUrl(url: string, udid?: string): Promise<Result> {
  const target = udid ?? "booted";
  const r = await run("xcrun", ["simctl", "openurl", target, url]);
  return r.ok ? { ok: true, value: undefined } : r;
}

export async function memoryWarning(udid?: string): Promise<Result> {
  return runOp(["memory-warning", ...udidArgs(udid)]);
}

export async function listStreams(): Promise<Result<string>> {
  const r = await run(SERVE_SIM_BIN, ["--list"]);
  return r.ok ? { ok: true, value: r.value.stdout } : r;
}

export { isServerRunning };
