// WebMCP on a supplier site: the page registers the one read it publishes, so a browser agent that
// is already on this origin can ask for the quote instead of reading the page.
// document.modelContext.registerTool() (Chrome/Edge origin trials), navigator.modelContext and the
// spec's window.toolManager are all accepted; a browser that offers none of them gets plain HTML.
import { App } from "./script.js";

const registry = () =>
  (typeof document !== "undefined" && document.modelContext && document.modelContext.registerTool && document.modelContext) ||
  (typeof navigator !== "undefined" && navigator.modelContext && navigator.modelContext.registerTool && navigator.modelContext) ||
  (typeof window !== "undefined" && window.toolManager && window.toolManager.registerTool && window.toolManager) ||
  null;

const TOOL = {
  name: "get_supplier_quote",
  description:
    "Read this supplier's published quote: reference, origin, unit price, freight, cold chain, whether an origin certificate is attached, loading time, and the terms this supplier states about it. This site states a quote; it does not publish a band and does not settle anyone else's quote.",
  inputSchema: { type: "object", additionalProperties: false, properties: {} },
  execute: () => App.page.getState(),
};

export async function register(reg = registry()) {
  if (!reg) return [];
  try {
    await reg.registerTool({ name: TOOL.name, description: TOOL.description, inputSchema: TOOL.inputSchema, execute: TOOL.execute });
    return [TOOL.name];
  } catch (err) {
    console.warn(`webmcp: ${TOOL.name} was not registered — ${err && err.message}`);
    return [];
  }
}

register().then((names) => {
  window.oneloadWebMcp = { tools: names, registry: Boolean(registry()) };
});
