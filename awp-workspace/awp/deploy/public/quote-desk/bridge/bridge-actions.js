// The reads this desk shares with other agent sites, through its action bridge.
//
// bridge/agent-manifest.json names this file. When another site's assistant calls this desk's
// network, the caller loads bridge/action-bridge.html in a hidden frame on this origin, and the
// frame shares what this module registers. The frame has no page, so this module imports only
// the desk's data and rules (site-actions.js -> script.js -> data/, judge.js, evidence-age.js)
// and never site.js or desk-ui.js.
//
// The one shared read is the page's own check_quote: the same name, description, input and
// code. It judges a price with the desk's rule, band and evidence age on a scratch copy of the
// desk, issues no receipt and never reads the buyer's ceiling. It returns only what the public
// page computes for anyone who types the same numbers, so it is shared with every site.
import { registerActions as registerPageActions } from "../site-actions.js";

export class BridgeActions {
  /** Every site on the web: the shared read returns only what the public page shows. */
  static EVERY_SITE = ["*"];

  /** The page's own actions this bridge shares, by name. Reads only. */
  static SHARED = ["check_quote"];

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
        return actions.register({ ...definition, availability: "bridge", callerOrigins: BridgeActions.EVERY_SITE });
      },
    });
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
