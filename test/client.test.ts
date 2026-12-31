import { test } from "node:test";
import assert from "node:assert/strict";
import { command, open } from "../client.ts";
import { setTimeout as delay } from "node:timers/promises";
test("local and SSH", () => {
  assert.deepEqual(command("", "default"), ["hermes", "-p", "default", "acp"]);
  const ssh = command("user@my-vps", "dev");
  assert.ok(ssh.includes("-oStrictHostKeyChecking=yes"));
  assert.ok(ssh.includes("-oBatchMode=yes"));
  assert.match(ssh.at(-1)!, /exec hermes -p dev acp$/);
  for (const bad of ["-x", "a;echo", "a b", "a$HOME", "a\nb"]) {
    assert.throws(() => command(bad, "default"));
    assert.throws(() => command("vps", bad));
  }
});
test(
  "local ACP handshake and /help",
  { skip: !process.env.HERMES_SMOKE },
  async () => {
    const req = {
      key: "test",
      op: "connect" as const,
      host: "",
      profile: "default",
      cwd: "",
      value: "",
    };
    let text = "";
    const c = open(req, (who, t) => {
      if (who === "Hermes") text += t;
    });
    async function wait() {
      for (
        let i = 0;
        i < 200 && ["busy", "connecting"].includes(c.view.state);
        i++
      )
        await delay(100);
      assert.equal(c.view.state, "ready", c.view.error);
    }
    try {
      await wait();
      c.act({ ...req, op: "send", value: "/help" });
      await wait();
      assert.ok(text.includes("/help"));
    } finally {
      c.close();
    }
  },
);
