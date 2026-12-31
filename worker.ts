import { defineFacet, contribute } from "@earendil-works/pi-roam/v1";
import {
  thingHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { Hermes, Connections } from "./contract.ts";
import { hermes } from "./plugin.ts";
import { createProvider } from "./provider.ts";
export default defineFacet((host, self) => {
  thingHarness(self, Hermes);
  thingHarness(self, Connections);
  contribute(host, hermes.id("worker"), (o) => {
    const settings = o.registry(SessionSettings);
    const runtime = createProvider(() => {
      const s = settings.value;
      if (!s?.known) return;
      const main = s.conversations.get(s.main);
      return (
        (main && "location" in main ? main.location : s.location) ?? undefined
      );
    });
    o.open(
      async () => runtime,
      (r) => r.close(),
    );
    o.contribute(ModelProviderCode, [
      { kind: Hermes.name, load: async () => runtime.provider },
    ]);
  });
});
