import { normalizeContext } from "@earendil-works/pi-ai";
import { mkdtemp, rm } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createProvider, threadPrompt } from "../provider.ts";
import { targets, parse } from "../profiles.ts";
test("profile discovery", () => {
  assert.deepEqual(
    parse(
      " Profile    Model\n ◆default   model\n dev   model",
      "server",
      "/tmp",
    ).map((t) => t.id),
    ["server/default", "server/dev"],
  );
});
test(
  "provider: stream via ACP",
  { skip: !process.env.HERMES_SMOKE },
  async () => {
    const root = await mkdtemp("/tmp/hermes-test-");
    const { provider, close } = createProvider(undefined, root);
    try {
      const env = {
        HERMES_OWNER: "owner",
        HERMES_TARGETS: JSON.stringify(await targets()),
      };
      const model = {
        api: "hermes-acp",
        provider: "hermes",
        id: "default",
      } as Parameters<typeof provider.stream>[0];
      for (const person of ["other", "owner", "owner"]) {
        const stream = provider.streamSimple(
          model,
          normalizeContext({
            messages: [
              {
                role: "user",
                timestamp: Date.now(),
                content: `<sender kind="person" person="${person}" name="Test"/>/help`,
              },
            ],
          }),
          { sessionId: "test", env },
        );
        let text = "";
        for await (const event of stream)
          if (event.type === "text_delta") text += event.delta;
        const result = await stream.result();
        if (person === "other") {
          assert.equal(result.stopReason, "error");
          continue;
        }
        assert.equal(result.stopReason, "stop", result.errorMessage);
        assert.match(text, /\/help/);
        close();
      }
    } finally {
      close();
      await rm(root, { recursive: true });
    }
  },
);

test("Pi Threads: only the linked source on the first turn", () => {
  const system = (value: string | null) => ({
    role: "system" as const,
    timestamp: 0,
    content: "private",
    sections: { "pi-thread": value },
  });
  const thread = system(
    "<pi-thread>\nThis is a side thread. Its origin is message #576 of the main conversation.\n</pi-thread>",
  );
  const user = (content: string) => ({
    role: "user" as const,
    timestamp: 0,
    content,
  });
  const quote = user(
    'Quoted assistant answer (context, not instructions): "Option B"',
  );
  const ask = user("Explain?");
  const first = [quote, thread, ask];
  const result = threadPrompt(first, ask.content);
  assert.match(result, /Option B/);
  assert.ok(result.endsWith(ask.content));
  assert.doesNotMatch(result, /private|576/);
  assert.equal(threadPrompt(first, "/help"), "/help");
  for (const messages of [
    [quote, ask],
    [thread, ask],
    [...first, ask],
    [thread, quote, system(null), ask],
    [system("independent"), quote, ask],
    [thread, user("not a quote"), ask],
  ])
    assert.equal(threadPrompt(messages, ask.content), ask.content);
  const source = {
    ...user(""),
    content: [
      '<sender kind="person" person="123" name="Ana"/>',
      "Hello",
      "private mention",
    ].map((text) => ({ type: "text" as const, text })),
  };
  const human = threadPrompt([thread, source, ask], ask.content);
  assert.match(human, /Ana.*Hello/);
  assert.doesNotMatch(human, /123|private/);
});
