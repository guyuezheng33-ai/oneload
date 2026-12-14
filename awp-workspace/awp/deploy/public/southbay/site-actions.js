// One read action: what this supplier states about its own quote.
import { App } from "./script.js";

export class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_supplier_quote",
      description:
        "Read this supplier's quote and the terms it states: unit price, freight, cold-chain line, certificate, loading time and the claims the supplier makes in its own words. It states, it does not prove.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      execute: () => App.page.getState(),
    });
  }
}

export const registerActions = SiteActions.registerActions;
