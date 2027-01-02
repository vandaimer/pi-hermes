import {
  constant,
  untilAborted,
  defineFacet,
  epochNow,
  method,
  obj,
  invalid,
  contribute,
} from "@earendil-works/pi-roam/v1";
import {
  DEFAULT_PROMPT_CACHE,
  ModelsRefreshedAt,
  PromptCache,
  type ModelId,
} from "@earendil-works/pi-roam/v1/providers";
import {
  thingServer,
  Things,
  makeThing,
  People,
  OneThing,
} from "@earendil-works/pi-roam/v1/server";
import {
  ModelDefinitions,
  ModelRows,
  modelInfo,
  modelRows,
  setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { probe, changeHost, savedHosts } from "./connections.ts";
import { Hermes, ID, Connections } from "./contract.ts";
import { hermes } from "./plugin.ts";
import { discover, type Target } from "./profiles.ts";
const Cache = hermes.thingValue(Hermes, "prompt-cache", {
  version: 1,
  schema: PromptCache,
  empty: { ...DEFAULT_PROMPT_CACHE, warm: false },
});
const Catalog = hermes.local("catalog", {
  version: 1,
  params: {},
  members: { rows: ModelRows, at: ModelsRefreshedAt, refresh: method(obj({})) },
});
function definition({ id, host, profile }: Target) {
  return {
    id: id as ModelId,
    name: `pi-hermes · ${host || "Local"} · ${profile}`,
    provider: ID,
    api: "hermes-acp",
    baseUrl: "acp://hermes",
    reasoning: false,
    input: ["text" as const],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 16384,
  };
}
export default defineFacet((host, self) => {
  let current: Target[] = [];
  host.serve(Catalog, (_, o) => {
    const infos = o.writable(current.map(definition).map(modelInfo));
    const at = o.writable<ModelsRefreshedAt>({ kind: "never" });
    let revision = 0;
    async function refresh() {
      const requested = ++revision;
      const next = await discover(current).catch(() => ({
        rows: [] as Target[],
        available: false,
      }));
      if (requested !== revision) return null;
      current = next.rows;
      infos.set(current.map(definition).map(modelInfo));
      at.set(
        next.available
          ? { kind: "refreshed", at: epochNow() }
          : { kind: "never" },
      );
      return null;
    }
    o.onLive(async (ctx) => {
      const scan = async () => {
        try {
          await refresh();
        } catch {
          current = [];
          infos.set([]);
          at.set({ kind: "never" });
        }
      };
      const timer = setInterval(scan, 300000);
      try {
        await scan();
        await untilAborted(ctx);
      } finally {
        clearInterval(timer);
      }
    });
    return {
      rows: modelRows(
        o,
        o.derive([infos], ([v]) => v),
      ),
      at: o.derive([at], ([v]) => v),
      refresh,
    };
  });
  thingServer(host, Connections, {
    implement: ({ self: o }) => {
      const catalog = o.get(Catalog, {});
      const hosts = o.writable<{ host: string; cwd: string }[]>([]);
      let syncRevision = 0;
      const sync = async () => {
        const requested = ++syncRevision;
        const rows = await savedHosts();
        if (requested === syncRevision) hosts.set(rows);
      };
      const write = async (
        input: { host: string; cwd: string },
        remove: boolean,
        previous = "",
      ) => {
        try {
          await changeHost(input, remove, previous);
        } catch (e) {
          await sync().catch(() => {});
          throw invalid(
            "args",
            e instanceof Error && e.message.startsWith("Host changed")
              ? e.message
              : "Could not update hosts.json. Check the file and permissions.",
          );
        }
        await sync();
      };
      o.onLive(async (ctx) => {
        await sync().catch(() => {});
        await untilAborted(ctx);
      });
      const check = async (input: { host: string; cwd: string }) => {
        try {
          return await probe(input);
        } catch (e) {
          throw invalid(
            "args",
            e instanceof Error ? e.message : "Connection failed.",
          );
        }
      };
      return {
        hosts: () => o.derive([hosts], ([v]) => v),
        test: check,
        save: async (input, ctx) => {
          if (!input.host) throw invalid("args", "Enter an SSH host.");
          const result = await check(input);
          await write(
            { host: input.host, cwd: result.cwd },
            false,
            input.previous,
          );
          await catalog.refresh({}, ctx);
          return result;
        },
        remove: async (input, ctx) => {
          await write(input, true);
          await catalog.refresh({}, ctx);
          return null;
        },
      };
    },
  });
  thingServer(host, Hermes, {
    policy: { restrict: {} },
    values: [Cache],
    implement: ({ thing, self: o }) => {
      const catalog = o.get(Catalog, {});
      const cache = Cache.at(o, thing);
      return {
        info: constant({
          providerType: ID,
          providerName: "pi-hermes",
          method: "api_key" as const,
          status: "signedIn" as const,
          catalog: { kind: "listed" as const },
        }),
        models: o.list("models", catalog.rows).value,
        authorize: async (_, ctx) => {
          const owner = await (await ctx.get(People, {})).owner({}, ctx);
          return {
            auth: { apiKey: "hermes-acp-local" },
            env: {
              HERMES_DEVICE: (
                await ctx.get(OneThing, { kind: ThisDevice.name })
              ).thing.value,
              HERMES_OWNER: owner.person,
              HERMES_TARGETS: JSON.stringify(current),
            },
          };
        },
        signInAgain: async () => {
          throw invalid("args", "Use hermes setup");
        },
        modelsRefreshedAt: o.derive([catalog.at], ([at]) => at),
        refreshModels: (_, ctx) => catalog.refresh({}, ctx),
        promptCache: cache.value,
        setPromptCache: (change, ctx) => setPromptCache(cache, change, ctx),
      };
    },
  });
  self.contribute(ModelDefinitions, [
    {
      kind: Hermes.name,
      definition: async (_, id) =>
        current.map(definition).find((m) => m.id === id),
      typed: async () => [],
    },
  ]);
  contribute(host, hermes.id("install"), (o) => {
    const things = o.get(Things, {});
    o.onLive(async (ctx) => {
      const workspace = await things.pi({}, ctx);
      await makeThing(
        things,
        Hermes,
        {
          workspace,
          by: { kind: "plugin", plugin: hermes.name },
          key: "models",
          name: "pi-hermes",
          input: {},
        },
        ctx,
      );
    });
  });
});
