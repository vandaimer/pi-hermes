import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import type { Request, View } from "./types.ts";
export function command(host: string, profile: string) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(profile))
    throw Error("Invalid profile.");
  const args = ["-p", profile, "acp"];
  if (!host) return ["hermes", ...args];
  if (!/^(?:[\w][\w.-]*@)?[a-zA-Z0-9_][\w.-]*$/.test(host))
    throw Error("Use an SSH alias or user@host.");
  return [
    "ssh",
    "-T",
    "-oBatchMode=yes",
    "-oStrictHostKeyChecking=yes",
    "-oConnectTimeout=12",
    "-oClearAllForwardings=yes",
    "-oForwardAgent=no",
    "--",
    host,
    `PATH="$HOME/.local/bin:$PATH"; export PATH; exec hermes ${args.join(" ")}`,
  ];
}
export function open(
  { host, profile, cwd }: Request,
  emit?: (who: string, text: string) => void,
  resume = "",
) {
  const [cmd, ...args] = command(host, profile);
  const dir = cwd || (!host ? homedir() : "");
  if (!dir.startsWith("/") || dir.includes("\0"))
    throw Error("Enter an absolute directory path on the target machine.");
  const child = spawn(cmd, args, {
    cwd: homedir(),
    env: {
      ...process.env,
      PATH: `${homedir()}/.local/bin:${process.env.PATH}`,
    },
  });
  const view: View = {
    state: "connecting",
    sessionId: "",
    error: "",
  };
  let sessionId = "",
    seq = 2,
    err = "",
    pending: string | number | undefined,
    turn = 0,
    expected: number | undefined = 1;
  let idle: NodeJS.Timeout | undefined;
  function watchTurn() {
    if (idle) idle.refresh();
    else idle = setTimeout(() => close("Hermes stopped responding."), 600_000);
  }
  const timer = setTimeout(
    () => close("Timed out connecting to Hermes."),
    45000,
  );
  function write(data: object) {
    if (!child.stdin.destroyed)
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...data }) + "\n");
  }
  function close(error = "") {
    if (view.state === "closed") return;
    clearTimeout(timer);
    clearTimeout(idle);
    if (view.state === "busy") {
      answer("");
      write({ method: "session/cancel", params: { sessionId } });
    }
    view.state = "closed";
    view.error = error;
    delete view.ask;
    child.stdin.end();
    child.kill();
    setTimeout(() => {
      if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    }, 2000).unref();
  }
  child.on("error", (e) => close(e.message));
  child.stdin.on("error", () => close("ACP channel interrupted."));
  child.stderr.on("data", (b) => {
    err = (err + b).slice(-2000);
  });
  child.on("close", () =>
    close(
      host
        ? `SSH/Hermes disconnected. Check your SSH key, known hosts and hermes acp. ${err.match(/Permission denied|Host key verification failed|Connection refused|Could not resolve hostname|hermes: not found/i)?.[0] ?? ""}`
        : "Hermes disconnected. Check the profile and run hermes acp --check.",
    ),
  );
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (view.state === "closed") return;
    try {
      const { method, id, result, error, params: p } = JSON.parse(line);
      if (method) {
        if (
          method === "session/update" &&
          view.state === "busy" &&
          p.sessionId === sessionId
        ) {
          watchTurn();
          const u = p.update;
          if (
            u.sessionUpdate === "agent_message_chunk" &&
            u.content.type === "text"
          )
            emit?.("Hermes", u.content.text);
          if (u.sessionUpdate === "tool_call")
            emit?.("Tool", String(u.title || u.kind));
        }
        if (id != null) {
          if (
            method === "session/request_permission" &&
            p.sessionId === sessionId &&
            pending === undefined &&
            view.state === "busy"
          ) {
            pending = id;
            view.ask = {
              id: `${turn}:${id}`,
              title: String(p.toolCall?.title || "Allow this tool?"),
              options: p.options
                .filter((o: { kind: string }) =>
                  ["allow_once", "reject_once"].includes(o.kind),
                )
                .map(
                  ({
                    optionId,
                    name,
                    kind,
                  }: {
                    optionId: string;
                    name: string;
                    kind: string;
                  }) => ({
                    optionId,
                    kind,
                    name,
                  }),
                ),
            };
          } else if (method === "session/request_permission")
            write({ id, result: { outcome: { outcome: "cancelled" } } });
          else write({ id, error: { code: -32601, message: "Unsupported" } });
        }
        return;
      }
      // Replies may arrive late. Only the outstanding request owns state.
      if (expected === undefined || id !== expected) return;
      expected = undefined;
      clearTimeout(idle);
      idle = undefined;
      if (error) {
        const msg = String(error.message || "ACP error").slice(0, 800);
        if (view.state === "connecting") close(msg);
        else {
          view.error = msg;
          view.state = "ready";
          pending = undefined;
          delete view.ask;
        }
        return;
      }
      if (id === 1) {
        expected = 2;
        write({
          id: 2,
          method: resume ? "session/load" : "session/new",
          params: {
            cwd: dir,
            mcpServers: [],
            ...(resume ? { sessionId: resume } : {}),
          },
        });
      } else if (id === 2) {
        sessionId = resume || result?.sessionId;
        if (typeof sessionId !== "string" || !sessionId) throw Error();
        clearTimeout(timer);
        view.state = "ready";
        view.sessionId = sessionId;
      } else if (id === turn) {
        view.state = "ready";
        pending = undefined;
        delete view.ask;
        if (result?.stopReason !== "end_turn")
          emit?.("Session", String(result?.stopReason || "End"));
      }
    } catch {
      close("Invalid ACP response. Check your Hermes version.");
    }
  });
  write({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "pi-hermes", version: "0.2.1" },
    },
  });
  function answer(optionId: string) {
    if (pending === undefined) return;
    const outcome = optionId
      ? { outcome: "selected", optionId }
      : { outcome: "cancelled" };
    write({ id: pending, result: { outcome } });
    pending = undefined;
    delete view.ask;
  }
  return {
    view,
    close,

    act({ op, value }: Request) {
      if (op === "send" && view.state === "ready" && value.trim()) {
        view.error = "";
        view.state = "busy";
        expected = turn = ++seq;
        watchTurn();

        write({
          id: turn,
          method: "session/prompt",
          params: { sessionId, prompt: [{ type: "text", text: value }] },
        });
      }
      if (op === "stop" && view.state === "busy") {
        answer("");
        write({ method: "session/cancel", params: { sessionId } });
      }
      if (op === "answer" && view.ask) {
        const [ticket, option] = JSON.parse(value);
        if (
          ticket === view.ask.id &&
          (!option || view.ask.options.some((o) => o.optionId === option))
        ) {
          answer(option);
          watchTurn();
        }
      }
      if (op === "close") close();
    },
  };
}
