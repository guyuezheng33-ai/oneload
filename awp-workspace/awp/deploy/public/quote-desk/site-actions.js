// The site's actions: what an assistant, a visitor's own agent, or a partner agent may
// call on this page. Each one wraps a rule that already lives in script.js.
import { App } from "./script.js";

export class SiteActions {
  /**
   * :param actions: The runtime's ActionRegistry.
   */
  static registerActions(actions) {
    actions.register({
      name: "get_desk_state",
      description:
        "Read the desk: every quote with its cost lines, and for settled quotes the landed price, verdict and receipt id. Start here, and again whenever a call reports a stale version.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      execute: () => App.page.getState(),
    });

    actions.register({
      name: "settle_quote",
      description:
        "Settle one quote and issue a receipt: which cost lines it leaves out, whether its origin is in season this month, and where its landed price sits against the public band. The verdict is PASS, INCOMPLETE or FAIL, and the receipt names every source it used.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["quoteId"],
        properties: {
          quoteId: {
            type: "string",
            description: "The quote to settle, exactly as listed by get_desk_state.",
            enum: App.page.quoteIds(),
          },
        },
      },
      execute: (args) => App.page.settle(args.quoteId),
    });

    actions.register({
      name: "lock_order",
      description:
        "Lock a settled price into a purchase intent. Only a PASS receipt can be locked, and the call carries the desk version it was decided on, so a changed desk is refused instead of locked silently. This writes an order and cannot be undone.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["quoteId", "receiptId", "expectedVersion"],
        properties: {
          quoteId: {
            type: "string",
            description: "The quote to lock, exactly as listed by get_desk_state.",
            enum: App.page.quoteIds(),
          },
          receiptId: {
            type: "string",
            description: "The receipt that made this quote a PASS, for example R-001.",
          },
          expectedVersion: {
            type: "integer",
            description: "The desk version this decision was made on, from get_desk_state.",
          },
        },
      },
      execute: (args) => App.page.lockOrder(args),
    });
  }
}

export const registerActions = SiteActions.registerActions;
