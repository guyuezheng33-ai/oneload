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
      name: "get_evidence_age",
      description:
        "How old the price evidence behind the desk's band is on a date: the band's newest observation, its age in days, the tier (fresh, aging, stale or expired), how much the engine widens the band at that age, and the dates after which a PASS stops being contract-grade and the desk stops pricing. Reads only. The worked quotes are dated the day the band was published; a typed quote carries its own date.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          quoteDate: {
            type: "string",
            description: "The quote date as YYYY-MM-DD. Leave it out for today.",
          },
        },
      },
      execute: (args) => App.page.evidenceFor(args && args.quoteDate),
    });

    // The read other sites may call: bridge/bridge-actions.js shares this same definition with
    // every origin, because it returns only what the public page computes for anyone who types
    // the same numbers.
    actions.register({
      name: "check_quote",
      description:
        "Price-check a tomato quote that is not on the board, without settling it: the desk's own rule, band and evidence age, and no receipt. Give the unit price, and the freight, cold-chain surcharge and certificate only as the quote states them: a line the quote leaves out stays out, and the answer is INCOMPLETE. Returns the verdict (PASS, INCOMPLETE or FAIL), the landed price, the band and its sample, and how old the band's newest price is on the quote date, which defaults to today. Reads only; nothing is recorded and nothing can be locked from it.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["unitPrice"],
        properties: {
          unitPrice: { type: "number", description: "The quote's unit price in USD per kg: the number the band judges." },
          freight: { type: "number", description: "Freight in USD per kg. Leave it out if the quote does not state it." },
          coldChain: { type: "number", description: "The cold-chain surcharge in USD per kg, on its own line. Leave it out if the quote does not state it." },
          certificate: { type: "boolean", description: "True only if the quote says an origin certificate is attached." },
          quoteDate: { type: "string", format: "date", description: "The quote date as YYYY-MM-DD. Leave it out for today." },
        },
      },
      execute: (args) => App.page.checkQuote(args),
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
