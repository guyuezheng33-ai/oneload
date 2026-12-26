// Mounts the assistant inside the quote desk page.
// Load it with: <script type="module" src="site.js"></script>
// The page needs the mount markup from the skill's assistant-section.html.
import { App } from "./script.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. Before each irreversible action it shows its own
 * confirmation dialog, written for the visitor.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "I can settle each quote on this desk: what the price leaves out, whether the origin is in season, and where the landed price sits against the published band. Only a passing receipt can be locked.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings.
   */
  static DIALOGS = {
    "lock_order": {
      title: "Lock this price?",
      sentence: "This writes a purchase intent that carries the receipt, and it cannot be undone.",
      confirm: "Lock the price",
      decline: "Don't lock",
    },
  };

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      // Without a key the chat cannot answer yet. This is the same test as the
      // runtime's "API key required" badge in runtime/ui.js.
      const needsKey = !booted.engine.mockLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as a partner site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    // This page's dialog shows one action with its details and runs the site's own check.
    // A chat form that bundles such an action with others would skip both, so nothing
    // runs.
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // A partner's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names the partner's origin, and this page's check never runs.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        // A dialog would offer a button that cannot work. The runtime runs nothing
        // and gives the agent this reason as an "Error from tool" message.
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline".
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words from DIALOGS, the readable
   * details and the exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation, with action, origin, effect and
   *   arguments.
   * :return: The title, sentence, button labels, details, exact call text and the
   *   site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action from the page's own read-only
   * operations, so no rule is copied here. When the operation's own check refuses the
   * call, return {refusal: reason}, and review() opens no dialog.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    if (action === "lock_order") {
      const check = App.page.checkOrder(args);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return {
        Supplier: check.quote,
        "Landed price": `${check.landed} USD per kg`,
        Receipt: check.receipt,
        Verdict: check.verdict,
        Sources: check.sources,
      };
    }
    return {};
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
// The runtime is ~1.8 MB (chat UI + the LangChain agent bundle), and the page's own settlement
// buttons never touch it, so it is not loaded until the visitor asks for the assistant. That is
// also the honest shape of the claim: the deterministic part is what loads by default.
if (typeof window !== "undefined") {
  let booted = null;
  const start = () => {
    booted = booted || AssistantMount.start();
    return booted;
  };
  const button = document.querySelector("#assistant-start");
  if (button) {
    button.addEventListener("click", () => {
      button.disabled = true;
      button.textContent = "Loading the assistant…";
      // Say what actually happened. A button frozen on "Loading…" after the chat appears
      // reads as a failure, and a failure has to offer the visitor a second try.
      Promise.resolve(start()).then(
        () => {
          button.textContent = "Assistant loaded";
        },
        () => {
          button.disabled = false;
          button.textContent = "Try the assistant again";
        },
      );
    });
  }
  const section = document.querySelector("#assistant");
  if (section) {
    // Focusing the chat or clicking into the assistant counts as asking for it too, so a
    // keyboard user who tabs to the chat does not have to find the button first.
    section.addEventListener("focusin", () => start(), { once: true });
  }

  // The page's own key form. It saves the tab's setup the same way the runtime's settings
  // panel does, then starts the chat, so a visitor who pastes a key never has to find the
  // settings panel first. The key stays in this browser: it goes into sessionStorage and
  // localStorage under runtime/byok.js's own names, never into a request to this host.
  // A pasted key names its own provider. Without this the picker's default decides, and a
  // visitor who pastes an OpenRouter key while the list stands on Otari gets a request its
  // router refuses. The list still decides when a key carries no telling prefix, and a
  // visitor who wants another router can move the list: this only fills in the obvious case.
  const ROUTER_BY_KEY = [
    // An EU key is refused by the US API with HTTP 421, so its own prefix has to be tested first.
    [/^otk_v1_eu_/, "https://eu.api.otari.ai/api/v1|alibaba/qwen3.8-flash"],
    [/^otk_/, "https://api.otari.ai/api/v1|alibaba/qwen3.8-flash"],
    [/^sk-or-/, "https://openrouter.ai/api/v1|google/gemma-4-31b-it:free"],
    [/^sk-ant-/, "https://api.anthropic.com/v1|claude-3-5-haiku-latest"],
    [/^sk-/, "https://api.openai.com/v1|gpt-4o-mini"],
    [/^AIza/, "https://generativelanguage.googleapis.com/v1beta|gemini-2.0-flash"],
    [/^gsk_/, "https://api.groq.com/openai/v1|llama-3.3-70b-versatile"],
  ];
  const routerForKey = (key) => {
    for (const [pattern, route] of ROUTER_BY_KEY) if (pattern.test(key)) return route;
    return "";
  };

  const form = document.querySelector("#assistant-byok");
  const status = document.querySelector("#byok-status");
  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const field = document.querySelector("#byok-key");
      const choice = document.querySelector("#byok-router");
      const key = field ? field.value.trim() : "";
      const picked = String(choice ? choice.value : "");
      const [router, model] = (routerForKey(key) || picked).split("|");
      if (!key) {
        if (status) status.textContent = "Paste your key first, or use Connect with OpenRouter in ⚙ AI model settings.";
        if (field) field.focus();
        return;
      }
      if (status) status.textContent = "Key saved in this browser. Loading the assistant…";
      import("./runtime/byok.js")
        .then((byok) => {
          byok.upsertByokProfile({ key, router, model });
          byok.saveTabByokSetup({ key, router, model });
          return start();
        })
        .then(() => {
          if (status) status.textContent = "Assistant ready. Ask it a question below; the key is used only for that request.";
          const box = document.querySelector("#ns-input");
          if (box) box.focus();
        })
        .catch(() => {
          if (status) status.textContent = "The assistant's runtime did not load. Reload the page and try again; the settlement buttons above still work.";
        });
    });
  }
}
