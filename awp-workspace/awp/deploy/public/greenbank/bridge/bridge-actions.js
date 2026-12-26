// The reads this supplier shares with other agent sites, through its action bridge.
//
// bridge/agent-manifest.json names this file. When another site's assistant calls this
// supplier's network, the caller loads bridge/action-bridge.html in a hidden frame on this
// origin, and the frame shares what this module registers. The frame has no page, so this
// module imports only the site's data and rules (site-actions.js -> script.js -> data/quote.js,
// data/cost.js) and never site.js.
//
// Two shared reads, both of them the page's own: get_supplier_quote, which returns what the
// public page already shows; and requote, which is the supplier answering a second time for a
// stated date, out of its own cost file. requote is arithmetic, not a transaction — it stores
// nothing on this origin — which is why the bridge can share it at all: the bridge never shares
// a write.
import { registerActions as registerPageActions } from "../site-actions.js";

export class BridgeActions {
  /** The sites allowed to call these reads, as exact origins: the buyer's desk. */
  static CALLERS = ["http://127.0.0.1:9201"];

  /** The page's own actions this bridge shares, by name. Reads only. */
  static SHARED = ["get_supplier_quote", "requote"];

  /**
   * Register the shared reads, each one exactly as the page defines it.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   * :raises Error: When a shared action is not a read: the bridge never shares a write.
   */
  static registerActions(actions) {
    registerPageActions({
      register: (definition) => {
        if (!BridgeActions.SHARED.includes(definition.name)) return null;
        if (definition.effect !== "read") {
          throw new Error(`${definition.name} is not a read, so the bridge does not share it.`);
        }
        return actions.register({ ...definition, availability: "bridge", callerOrigins: BridgeActions.CALLERS });
      },
    });
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
