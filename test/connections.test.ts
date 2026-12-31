import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, stat } from "node:fs/promises";
import { changeHost, probe, savedHosts } from "../connections.ts";
import { discover, readHosts } from "../profiles.ts";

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

test("Concurrent saves cannot overwrite an edit or resurrect a removed host", async (t) => {
  const home = process.env.HOME;
  const root = await mkdtemp("/tmp/hermes-race-");
  t.after(async () => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    await rm(root, { recursive: true, force: true });
  });
  process.env.HOME = root;
  const original = { host: "lab", cwd: "/old" };
  const next = { host: "lab", cwd: "/new" };
  await changeHost(original);
  const changes = await Promise.allSettled([
    changeHost(next, false, original.cwd),
    changeHost({ ...next, cwd: "/other" }, false, original.cwd),
  ]);
  assert.deepEqual(
    changes.map((r) => r.status),
    ["fulfilled", "rejected"],
  );
  await assert.rejects(changeHost(original), /changed/);
  await changeHost(next, true);
  await assert.rejects(changeHost(original, false, next.cwd), /changed/);
  assert.deepEqual(await savedHosts(), []);
});

test("SSH checks enforce strict options, handle quoted paths and diagnose trust failures", async (t) => {
  const root = await mkdtemp("/tmp/hermes-ssh-");
  const old = process.env.PATH;
  t.after(async () => {
    process.env.PATH = old;
    await rm(root, { recursive: true, force: true });
  });
  process.env.PATH = root + ":" + old;
  await writeFile(
    root + "/ssh",
    `#!/bin/sh
case "$*" in *-oBatchMode=yes*-oStrictHostKeyChecking=yes*-oClearAllForwardings=yes*-oForwardAgent=no*) ;; *) exit 1;; esac
while [ "$1" != -- ]; do shift; done
case "$2" in
 unknown) echo 'Host key verification failed' >&2; exit 255;;
 denied) echo 'Permission denied' >&2; exit 255;;
 lab) exec /bin/sh -c "$3";;
esac`,
    { mode: 0o700 },
  );
  await writeFile(
    root + "/hermes",
    `#!/bin/sh
case "$*" in
 'profile list') echo ' coding   model';;
 '-p coding acp --check') exit 0;;
 *) exit 1;;
esac`,
    { mode: 0o700 },
  );
  const { symlink } = await import("node:fs/promises");
  const home = process.env.HOME;
  t.after(() => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
  });
  process.env.HOME = root;
  const cwd = root + "/team's folder";
  await mkdir(cwd);
  assert.equal((await probe({ host: "lab", cwd })).profile, "coding");
  await assert.rejects(probe({ host: "unknown", cwd }), /host key/);
  await assert.rejects(probe({ host: "denied", cwd }), /Access denied/);
  await mkdir(root + "/line\nbreak");
  await symlink(root + "/line\nbreak", root + "/link");
  await assert.rejects(probe({ host: "lab", cwd: root + "/link" }), /absolute/);
});

test("Total discovery failure preserves only unchanged configured destinations", async (t) => {
  const root = await mkdtemp("/tmp/hermes-outage-");
  const home = process.env.HOME;
  t.after(async () => {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    await rm(root, { recursive: true, force: true });
  });
  process.env.HOME = root;
  await mkdir(root + "/.local/bin", { recursive: true });
  for (const tool of ["ssh", "hermes"])
    await writeFile(root + "/.local/bin/" + tool, "#!/bin/sh\nexit 1\n", {
      mode: 0o700,
    });
  const dest = { host: "lab", cwd: "/project" };
  const previous = [{ ...dest, profile: "default", id: "lab/default" }];
  await changeHost(dest);
  assert.deepEqual(await discover(previous), {
    rows: previous,
    available: false,
  });
  await changeHost({ ...dest, cwd: "/other" }, false, dest.cwd);
  assert.deepEqual((await discover(previous)).rows, []);
  await changeHost({ ...dest, cwd: "/other" }, true);
  assert.deepEqual((await discover(previous)).rows, []);
});
