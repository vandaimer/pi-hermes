import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, rename, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { command } from "./client.ts";
import { parse, readHosts } from "./profiles.ts";

type Destination = { host: string; cwd: string };
export async function savedHosts() {
  const config = await readHosts();
  return Object.entries(config).flatMap(([host, cwd]) =>
    host !== "local" && typeof cwd === "string" ? [{ host, cwd }] : [],
  );
}
function validate(host: string, cwd: string) {
  if (host === "local" || host === "__proto__")
    throw Error("Use an SSH host other than this reserved name.");
  command(host, "default");
  if (cwd && (!cwd.startsWith("/") || /[\x00-\x1f]/.test(cwd)))
    throw Error("Use an absolute directory or leave it blank.");
}
export async function probe({ host, cwd }: Destination) {
  validate(host, cwd);
  const [bin, ...args] = command(host, "default");
  async function run(script: string) {
    try {
      const cmd =
        'export PATH="$HOME/.local/bin:$PATH" NO_COLOR=1 COLUMNS=300; ' +
        script;
      const { stdout } = await promisify(execFile)(
        host ? bin : "/bin/sh",
        host ? [...args.slice(0, -1), cmd] : ["-c", cmd],
        { timeout: 18000, maxBuffer: 256 * 1024 },
      );
      return stdout;
    } catch (e) {
      const {
        stderr = "",
        killed,
        code,
      } = e as { stderr?: string; killed?: boolean; code?: number };
      if (killed)
        throw Error("Connection timed out. Check the host and network.");
      if (
        /host key verification failed|host identification has changed/i.test(
          stderr,
        )
      )
        throw Error(
          "Verify the SSH host key on the Pi server before connecting.",
        );
      if (/Permission denied/i.test(stderr))
        throw Error(
          "Access denied. Check the SSH account, key and directory permissions.",
        );
      if (code === 127)
        throw Error("Hermes was not found on the destination PATH.");
      if (code === 72)
        throw Error("The directory is not accessible on the destination.");
      if (code === 255)
        throw Error(
          "SSH connection failed. Check your alias, host and network.",
        );
      throw Error(
        "Hermes check failed. Verify the profile with hermes acp --check.",
      );
    }
  }
  const dir = cwd ? "'" + cwd.replaceAll("'", "'\\''") + "'" : '"$HOME"';
  const output = await run(
    `cd ${dir} || exit 72; printf 'PI_DIR:'; pwd -P || exit 72; printf '\\000'; exec hermes profile list`,
  );
  const match = /^PI_DIR:(\/[^\x00]*)\n\x00/m.exec(output);
  if (!match || match[1].length > 2048)
    throw Error("Could not determine the working directory.");
  validate(host, match[1]);
  const profiles = parse(
    output.slice(match.index + match[0].length),
    host,
    match[1],
  ).map((p) => p.profile);
  const profile = profiles.includes("default") ? "default" : profiles[0];
  if (!profile)
    throw Error(
      "No profiles found. Run hermes profile list on the destination.",
    );
  command(host, profile);
  await run(`cd ${dir} || exit 72; exec hermes -p ${profile} acp --check`);
  return { cwd: match[1], profiles, profile };
}
// Serialize read-modify-write operations, preserving other hosts and the local override.
let writing = Promise.resolve();
export function changeHost(
  { host, cwd }: Destination,
  remove = false,
  previous = "",
) {
  const job = writing.then(async () => {
    if (!host) throw Error("Enter an SSH host.");
    validate(host, cwd);
    const config = await readHosts();
    if (remove) {
      if (config[host] !== cwd)
        throw Error("Host changed. Reload before removing it.");
      delete config[host];
    } else {
      if (!cwd) throw Error("Missing directory.");
      const existing = Object.hasOwn(config, host) ? config[host] : undefined;
      if (existing !== (previous || undefined))
        throw Error("Host changed. Reload before saving it.");
      config[host] = cwd;
    }
    const root = homedir() + "/.local/share/pi-hermes";
    await mkdir(root, { mode: 0o700, recursive: true });
    const tmp = root + "/" + randomUUID() + ".tmp";
    try {
      await writeFile(tmp, JSON.stringify(config, null, 2) + "\n", {
        mode: 0o600,
        flag: "wx",
      });
      await rename(tmp, root + "/hosts.json");
    } finally {
      await rm(tmp, { force: true });
    }
  });
  writing = job.catch(() => {});
  return job;
}
