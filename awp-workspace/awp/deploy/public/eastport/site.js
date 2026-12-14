// Mounts this supplier's assistant. Same shape as the buyer's desk, its own palette.
import { App } from "./script.js";

export class AssistantMount {
  static GREETING = "I can tell you what this quote states: the cost lines, the certificate, the loading time, and what this supplier does not claim.";

  static DIALOGS = {};

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      const needsKey = !booted.engine.mockLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        const first = document.querySelector("#ns-msgs .ns-msg.bot");
        if (first) first.textContent = AssistantMount.GREETING;
      }
      return booted.engine;
    } catch (error) {
      status.textContent = "The assistant could not load. The quote above still stands.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }
}

if (typeof window !== "undefined") {
  // The runtime is ~1.8 MB and the quote itself never touches it, so it waits until asked.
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
    section.addEventListener("focusin", () => start(), { once: true });
  }
}
