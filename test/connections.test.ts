import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, stat } from "node:fs/promises";
import { changeHost, probe, savedHosts } from "../connections.ts";
import { readHosts } from "../profiles.ts";

test("host management preserves local overrides, rejects stale deletes and handles paths with quotes", async (t) => {
  const home = process.env.HOME;
  const root = await mkdtemp("/tmp/hermes-check-");
  t.after(async () => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    await rm(root, { recursive: true, force: true });
  });
  process.env.HOME = root;
  const folder = root + "/team's space";
  await mkdir(folder);
  await mkdir(root + "/.local/bin", { recursive: true });
  await writeFile(
    root + "/.local/bin/hermes",
    `#!/bin/sh
case "$*" in
 'profile list') echo ' default   model';;
 '-p default acp --check') exit 0;;
 *) exit 1;;
esac`,
    { mode: 0o700 },
  );
  const result = await probe({ host: "", cwd: folder });
  assert.equal(result.cwd, folder);
  assert.equal(result.profile, "default");
  await assert.rejects(
    probe({ host: "", cwd: folder + "/missing" }),
    /not accessible/,
  );
  await assert.rejects(probe({ host: "-bad", cwd: "" }), /alias/);
  await assert.rejects(probe({ host: "lab", cwd: "relative" }), /absolute/);
  await mkdir(root + "/.local/share/pi-hermes", { recursive: true });
  const path = root + "/.local/share/pi-hermes/hosts.json";
  await writeFile(path, JSON.stringify({ local: "/srv/local" }));
  const a = { host: "lab", cwd: "/srv/a" },
    b = { host: "other", cwd: "/srv/b" };
  await Promise.all([changeHost(a), changeHost(b)]);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await savedHosts(), [a, b]);
  await assert.rejects(changeHost({ ...a, cwd: "/old" }, true), /changed/);
  await changeHost(a, true);
  assert.deepEqual(await readHosts(), { local: "/srv/local", other: "/srv/b" });
});
