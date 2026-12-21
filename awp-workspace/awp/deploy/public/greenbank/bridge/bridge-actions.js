// The reads this supplier shares with other agent sites, through its action bridge.
//
// bridge/agent-manifest.json names this file. When another site's assistant calls this
// supplier's network, the caller loads bridge/action-bridge.html in a hidden frame on this
// origin, and the frame shares what this module registers. The frame has no page, so this
// module imports only the site's data and rules (site-actions.js -> script.js -> data/quote.js)
// and never site.js.
//
// The one shared read is the page's own get_supplier_quote: the same name, description, input
// and code, on a fresh copy of this supplier's data. It returns what the public page already
// shows. It is shared with the buyer's desk only; tools/prepare_deploy.mjs rewrites the local
// desk origin below to the public one in deploy/dist.
import { registerActions as registerPageActions } from "../site-actions.js";

export class BridgeActions {
  /** The sites allowed to call these reads, as exact origins: the buyer's desk. */
  static CALLERS = ["http://127.0.0.1:9201"];

  /** The page's own actions this bridge shares, by name. Reads only. */
  static SHARED = ["get_supplier_quote"];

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
