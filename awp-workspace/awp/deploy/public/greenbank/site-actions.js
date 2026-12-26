// Two read actions: what this supplier states about its own quotes, and what it can hold if asked
// to quote again for a date.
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

    actions.register({
      name: "requote",
      description:
        "Ask this supplier to re-quote for a date. It recomputes each of its quotes from its own purchase cost, drifted from the anchor month it publishes at the monthly rate it states, plus its margin and the batch factor for the grade: freight, cold-chain line, certificate and loading time stay as published. Every figure comes back beside the basis that produced it, so the caller can redo the arithmetic, and a cost line the supplier does not offer stays null. A read: it stores nothing and changes nothing on this site.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          asOf: {
            type: "string",
            description: "The date to quote for, YYYY-MM-DD. Defaults to the day of the question.",
          },
        },
      },
      execute: ({ asOf } = {}) => App.page.requote(asOf),
    });
  }
}

export const registerActions = SiteActions.registerActions;
