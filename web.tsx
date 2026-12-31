import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage, TerminalIcon } from "@earendil-works/pi-roam/v1/web";
import { Hermes } from "./contract.ts";
import { hermes } from "./plugin.ts";
const messages = hermes.messages({ en: { title: "Hermes" } });
export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  thingPage(self, Hermes, {
    title: messages.message("title"),
    icon: TerminalIcon,
    views: [],
  });
});
