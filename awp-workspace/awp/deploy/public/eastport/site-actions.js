// One read action: what this supplier states about its own quotes.
import { App } from "./script.js";

export class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_supplier_quote",
      description:
        "Read this supplier's quotes and the terms it states: for each quote ID the unit price, freight, cold-chain line, certificate, loading time and the claims the supplier makes in its own words. It also carries a read stamp, the origin serving the data and the moment that copy started serving, which the page itself never prints. It states, it does not prove.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      execute: () => App.page.getState(),
    });
  }
}

export const registerActions = SiteActions.registerActions;
