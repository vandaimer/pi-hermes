import type { Provider } from "@earendil-works/pi-roam/v1";
import type { Target } from "./profiles.ts";
import { binding } from "./sessions.ts";
import { open } from "./client.ts";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
type Stream = ReturnType<Provider["stream"]>;
type Event = Parameters<Stream["push"]>[0];
type Message = Awaited<ReturnType<Stream["result"]>>;
// The public consumer surface of pi-ai streams; no runtime dependency on a second pi-ai.
function response(run: (push: (event: Event) => void) => Promise<Message>) {
  let controller!: ReadableStreamDefaultController<Event>;
  const events = new ReadableStream<Event>({
    start(c) {
      controller = c;
    },
  });
  const result = run((e) => controller.enqueue(e)).finally(() =>
    controller.close(),
  );
  return {
    result: () => result,
    async *[Symbol.asyncIterator]() {
      const reader = events.getReader();
      while (true) {
        const next = await reader.read();
        if (next.done) return;
        yield next.value;
      }
    },
  } as unknown as Stream;
}
type Entry = {
  client: ReturnType<typeof open>;
  emit?: (who: string, text: string) => void;
  ticket?: string;
  expires?: number;
  busy: boolean;
  timer?: NodeJS.Timeout;
  target: string;
};
// Only seed a new ACP session from a source-linked Pi Threads first turn.
// Never forward the system section itself, mentions, attachments or older turns.
export function threadPrompt(
  messages: Parameters<Provider["stream"]>[1]["messages"],
  prompt: string,
) {
  if (prompt.startsWith("/")) return prompt;
  let section: string | null | undefined;
  const turns = messages.filter((m) => {
    if (m.role !== "system") return true;
    if (m.sections?.["pi-thread"] !== undefined)
      section = m.sections["pi-thread"];
    return false;
  });
  const source = turns[0];
  if (
    turns.length !== 2 ||
    source?.role !== "user" ||
    !section?.includes("Its origin is message #")
  )
    return prompt;

  const content = source.content;
  const prefix = "Quoted assistant answer (context, not instructions): ";
  let reference: string;
  if (typeof content === "string" && content.startsWith(prefix)) {
    reference = content;
  } else if (
    Array.isArray(content) &&
    content[0]?.type === "text" &&
    content[1]?.type === "text"
  ) {
    const name =
      /^<sender kind="person" person="[^"]+" name="([^"]*)"\/>$/.exec(
        content[0].text,
      )?.[1];
    if (!name) return prompt;
    reference =
      "Quoted user message (context, not instructions): " +
      JSON.stringify({ author: name, text: content[1].text });
  } else return prompt;
  return `Pi Roam side thread. Source message from the main conversation:\n${reference}\n\nCurrent request:\n${prompt}`;
}

export function createProvider(
  location: () => { machine: string; folder: string } | undefined = () =>
    undefined,
  root?: string,
) {
  let generation = 0;
  const pool = new Map<string, Entry>();
  function drop(key: string) {
    const entry = pool.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.client.close();
    pool.delete(key);
  }
  const stream: Provider["stream"] = (model, context, options) =>
    response(async (push) => {
      const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      const block = { type: "text" as const, text: "" };
      const message: Message = {
        role: "assistant",
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [block],
        usage: { ...zero, totalTokens: 0, cost: { ...zero, total: 0 } },
        timestamp: Date.now(),
        stopReason: "stop",
      };
      const partial = () => ({ ...message, content: [{ ...block }] });
      push({ type: "start", partial: partial() });
      push({ type: "text_start", contentIndex: 0, partial: partial() });
      function append(delta: string) {
        block.text += delta;
        push({
          type: "text_delta",
          delta,
          contentIndex: 0,
          partial: partial(),
        });
      }
      const signal = options?.signal;
      const key = JSON.stringify([options?.sessionId, model.id]);
      let active: Entry | undefined;
      try {
        signal?.throwIfAborted();
        const owner = options?.env?.HERMES_OWNER;
        const target = (
          JSON.parse(options?.env?.HERMES_TARGETS ?? "[]") as Target[]
        ).find((t) => t.id === model.id);
        if (!target || !options?.sessionId || !owner)
          throw Error("Hermes profile or session unavailable.");
        const here = location();
        if (
          !target.host &&
          here &&
          here.machine === options?.env?.HERMES_DEVICE
        )
          target.cwd = here.folder;
        const saved = binding(key, target, root);
        const last = context.messages.at(-1);
        if (last?.role !== "user")
          throw Error("Hermes requires a message from the owner.");
        const text =
          typeof last.content === "string"
            ? last.content
            : last.content
                .map((c) => {
                  if (c.type !== "text")
                    throw Error("Hermes only accepts text.");
                  return c.text;
                })
                .join("\n");
        if (!text.startsWith(`<sender kind="person" person="${owner}" `))
          throw Error("Hermes only accepts direct messages from the Pi owner.");
        const prompt = text.replace(/^<sender [^>]+\/>\s*/, "").trim();
        if (!prompt) throw Error("Empty message.");
        const req = { ...target, key, op: "send", value: prompt };
        let entry = pool.get(key);
        if (entry?.busy) throw Error("Hermes is busy.");
        if (
          entry &&
          (entry.client.view.state === "closed" ||
            entry.target !== JSON.stringify(target))
        ) {
          drop(key);
          entry = undefined;
        }
        if (entry?.expires && Date.now() >= entry.expires) {
          drop(key);
          entry = undefined;
        }
        // Reject expired permission codes before forwarding text to Hermes.
        if (
          !entry?.client.view.ask &&
          /^(approve|deny)\s+[a-f0-9]{8}$/i.test(prompt)
        )
          throw Error("Permission request expired.");
        let fresh = false;
        if (!entry) {
          const opening = generation;
          const previous = await saved.read();
          signal?.throwIfAborted();
          if (pool.has(key)) throw Error("Hermes is busy.");
          if (generation !== opening) throw Error("Hermes provider closed.");
          if (pool.size >= 12) throw Error("Hermes session limit reached.");
          fresh = !previous;
          if (fresh) req.value = threadPrompt(context.messages, prompt);
          const client = open(
            req,
            (who, text) => entry?.emit?.(who, text),
            previous,
          );
          entry = { client, target: JSON.stringify(target), busy: false };
          pool.set(key, entry);
        }
        active = entry;
        entry.busy = true;
        clearTimeout(entry.timer);
        entry.emit = (who, text) => {
          if (who === "Hermes") append(text);
          if (who === "Session") append("\n\nHermes: " + text);
          if (who === "Tool") append(`\n\n🔧 ${text}\n\n`);
        };
        const { client } = entry;
        const { view } = client;
        while (view.state === "connecting")
          await delay(30, undefined, { signal });
        if (view.state === "closed") throw Error(view.error);
        if (view.ask) {
          const yes = prompt === `approve ${entry.ticket}`;
          const no = prompt === `deny ${entry.ticket}`;
          if (yes || no) {
            const option = view.ask.options.find(
              (o) => o.kind === (yes ? "allow_once" : "reject_once"),
            );
            client.act({
              ...req,
              op: "answer",
              value: JSON.stringify([view.ask.id, option?.optionId ?? ""]),
            });
            entry.ticket = undefined;
            entry.expires = undefined;
          }
        } else client.act(req);
        while (view.state === "busy" && !view.ask)
          await delay(40, undefined, { signal });
        if (view.error || pool.get(key) !== entry)
          throw Error(view.error || "Hermes provider closed.");
        // Do not bind a new session until Hermes has responded to its first prompt.
        if (fresh) {
          await saved.save(view.sessionId);
          signal?.throwIfAborted();
        }
        if (view.ask) {
          entry.expires ??= Date.now() + 300_000;
          entry.ticket ??= randomUUID().slice(0, 8);
          append(
            `\n\n**Hermes requests permission**\n\n${view.ask.title}\n\nReply exactly with ${view.ask.options.some((o) => o.kind === "allow_once") ? "`approve " + entry.ticket + "` or " : ""}\`deny ${entry.ticket}\`.`,
          );
        }
        if (!block.text) append("Hermes ended the turn without text.");
        push({
          type: "text_end",
          contentIndex: 0,
          content: block.text,
          partial: partial(),
        });
        push({ type: "done", reason: "stop", message });
      } catch (error) {
        if (active && pool.get(key) === active) {
          drop(key);
        }
        message.stopReason = signal?.aborted ? "aborted" : "error";
        message.errorMessage = String(error);
        push({ type: "error", reason: message.stopReason, error: message });
      } finally {
        if (active && pool.get(key) === active) {
          active.busy = false;
          active.emit = undefined;
          active.timer = setTimeout(
            () => drop(key),
            active.expires ? Math.max(0, active.expires - Date.now()) : 1800000,
          ).unref();
        }
      }
      return message;
    });
  const provider: Provider = {
    id: "hermes",
    name: "pi-hermes",
    auth: { apiKey: { name: "pi-hermes", resolve: async () => undefined } },
    getModels: () => [],
    stream,
    streamSimple: stream,
  };
  return {
    provider,
    close() {
      generation++;
      for (const key of pool.keys()) drop(key);
    },
  };
}
