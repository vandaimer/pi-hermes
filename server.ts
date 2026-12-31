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
import { Hermes, ID } from "./contract.ts";
import { hermes } from "./plugin.ts";
import { targets, type Target } from "./profiles.ts";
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
    name: `Hermes · ${host || "Local"} · ${profile}`,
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
    async function refresh() {
      current = await targets();
      infos.set(current.map(definition).map(modelInfo));
      at.set({ kind: "refreshed", at: epochNow() });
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
  thingServer(host, Hermes, {
    policy: { restrict: {} },
    values: [Cache],
    implement: ({ thing, self: o }) => {
      const catalog = o.get(Catalog, {});
      const cache = Cache.at(o, thing);
      return {
        info: constant({
          providerType: ID,
          providerName: "Hermes",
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
          name: "Hermes",
          input: {},
        },
        ctx,
      );
    });
  });
});
