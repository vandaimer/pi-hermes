import { obj } from "@earendil-works/pi-roam/v1";
import {
  ModelProvider,
  type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { hermes } from "./plugin.ts";
export const Hermes = hermes.thing("models", {
  implements: ModelProvider,
  version: 2,
  ticks: {},
  input: obj({}),
});
export const ID = "hermes" as ProviderTypeId;
