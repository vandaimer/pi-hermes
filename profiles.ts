import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { readFile } from "node:fs/promises";
import { command } from "./client.ts";
export type Target = { host: string; cwd: string; profile: string; id: string };
export function parse(text: string, host: string, cwd: string): Target[] {
  const targets: Target[] = [];
  for (const line of text.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const match = /^\s*[◆◇●*]?\s*([\w][\w.-]*)\s{2,}\S/.exec(line);
    if (!match || match[1] === "Profile") continue;
    const profile = match[1];
    command(host, profile);
    targets.push({
      id: host ? `${host}/${profile}` : profile,
      profile,
      host,
      cwd,
    });
  }
  return targets;
}
export async function readHosts() {
  const path = homedir() + "/.local/share/pi-hermes/hosts.json";
  const config: unknown = JSON.parse(
    await readFile(path, "utf8").catch((e) => {
      if (e.code === "ENOENT") return "{}";
      throw e;
    }),
  );
  if (!config || typeof config !== "object" || Array.isArray(config))
    throw Error("Invalid hosts.json");
  return config as Record<string, unknown>;
}
export async function discover(previous: Target[] = []) {
  const entries = Object.entries({ local: homedir(), ...(await readHosts()) });
  const results = await Promise.allSettled(
    entries.map(async ([name, cwd]) => {
      const host = name === "local" ? "" : name;
      if (typeof cwd !== "string" || !cwd.startsWith("/"))
        throw Error(`Invalid directory: ${name}`);
      const [bin, ...args] = command(host, "default");
      const list = host
        ? [
            ...args.slice(0, -1),
            'PATH="$HOME/.local/bin:$PATH"; export PATH; exec hermes profile list',
          ]
        : ["profile", "list"];
      const { stdout } = await promisify(execFile)(bin, list, {
        timeout: 16000,
        env: {
          ...process.env,
          PATH: `${homedir()}/.local/bin:${process.env.PATH}`,
          NO_COLOR: "1",
          COLUMNS: "300",
        },
      });
      const rows = parse(stdout, host, cwd);
      if (!rows.length) throw Error(`No profiles found: ${name}`);
      return rows;
    }),
  );
  const found = results.flatMap((r) =>
    r.status === "fulfilled" ? r.value : [],
  );
  // A total outage is not a successful empty refresh. Never revive removed or moved destinations.
  if (found.length) return { rows: found, available: true };
  const configured = new Map(entries);
  return {
    rows: previous.filter((t) => configured.get(t.host || "local") === t.cwd),
    available: false,
  };
}
export async function targets() {
  const { rows: found } = await discover();
  if (!found.length)
    throw Error(
      "No accessible Hermes profiles. Check hermes profile list and hosts.json.",
    );
  return found;
}
