import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import type { Target } from "./profiles.ts";
// Never save prompts, replies, or credentials. Separate remote/local targets and folders.
export function binding(
  key: string,
  target: Target,
  root = homedir() + "/.local/share/pi-hermes/sessions",
) {
  const file =
    root +
    "/" +
    createHash("sha256")
      .update(JSON.stringify([key, target.host, target.profile, target.cwd]))
      .digest("hex");
  return {
    async read() {
      return readFile(file, "utf8").catch((e) => {
        if (e.code === "ENOENT") return "";
        throw e;
      });
    },
    async save(id: string) {
      await mkdir(root, { mode: 0o700, recursive: true });
      const tmp = file + "." + randomUUID();
      await writeFile(tmp, id, { mode: 0o600, flag: "wx" });
      await rename(tmp, file);
    },
  };
}
