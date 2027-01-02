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

import { arr, method, str } from "@earendil-works/pi-roam/v1";
export const labels = hermes.messages({
  en: {
    provider: "pi-hermes",
    title: "pi-hermes connections",
    edit: "Manage pi-hermes connections",
  },
});
const fields = { host: str({ max: 255 }), cwd: str({ max: 2048 }) };
const Host = obj(fields);
const Checked = obj({ cwd: str(), profiles: arr(str()), profile: str() });
export const Connections = hermes.thing("connections", {
  version: 1,
  seed: { name: "pi-hermes connections", input: {} },
  input: obj({}),
  state: { hosts: arr(Host) },
  methods: {
    test: method(Host, Checked),
    save: method(obj({ ...fields, previous: str({ max: 2048 }) }), Checked),
    remove: method(Host),
  },
  ticks: {
    edit: {
      label: labels.message("edit"),
      gives: ["hosts", "test", "save", "remove"],
    },
  },
});
