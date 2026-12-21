// Four isomorphic sites, one server file. `node server.mjs --site a` serves the AWP endpoints
// for whichever site folder it is pointed at: same code, different config, keys and peers.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPeers } from "./core/trust.mjs";
import { NonceStore, RateWindow } from "./core/limits.mjs";
import { Invoker } from "./core/invoke.mjs";
import { Outbound } from "./core/outbound.mjs";
import { verifyManifest } from "./core/manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const MODULES = {
  "quote.band": () => import("./caps/quote_band.mjs"),
  "quote.chain": () => import("./caps/quote_chain.mjs"),
  "trust.attest": () => import("./caps/trust_attest.mjs"),
  "quote.verdict": () => import("./caps/quote_verdict.mjs"),
};

const TYPES = {
  ".json": "application/json",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".csv": "text/csv; charset=utf-8",
  ".woff2": "font/woff2",
};
const OPEN = /^\/agent-manifest\.json$|^\/links\.json$|^\/agent-mcp\.json$|^\/[a-z0-9_]+\.network\.json$|^\/\.well-known\/nsdeploy(-agent)?\.json$|^\/\.well-known\/agent\.json$|^\/\.well-known\/peers\.json$|^\/spec\/|^\/caps\//;

/** Headers the static host must reproduce, or the spec surface stops being readable cross-origin. */
function staticHeaders(pathname) {
  const headers = { "Content-Type": TYPES[extname(pathname)] || "application/octet-stream" };
  if (OPEN.test(pathname)) headers["Access-Control-Allow-Origin"] = "*";
  if (pathname === "/runtime/sandbox-worker.js") {
    headers["Content-Security-Policy"] = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
  }
  return headers;
}

function cors(req) {
  const origin = req.headers.origin || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, awp-version",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

async function main() {
  const slug = argOf("site", "a");
  const siteDir = join(HERE, "sites", slug);
  const config = JSON.parse(readFileSync(join(siteDir, "config.json"), "utf8"));
  // Identity is signed into the manifest at generation time. `--origin` is for serving that
  // same signed identity at a different URL (a tunnel in front of the same bytes), not for
  // silently changing who this site is.
  const originOverride = argOf("origin", null);
  if (originOverride) config.origin = originOverride;
  // One origin serves both surfaces: the official agentic-web documents and page from `--static`,
  // and the AWP endpoints from this file. That is what makes AWP additive instead of a parallel
  // universe with its own URLs.
  const staticArg = argOf("static", null);
  const staticRoot = staticArg ? resolve(staticArg) : null;
  const port = Number(argOf("port", config.port));
  const publicDir = join(siteDir, "public");
  const stateDir = join(siteDir, "state");
  mkdirSync(join(stateDir, "receipts"), { recursive: true });

  const manifest = JSON.parse(readFileSync(join(publicDir, ".well-known", "agent.json"), "utf8"));
  const check = verifyManifest(manifest);
  if (!check.ok) {
    console.error(`refusing to serve ${slug}: manifest does not verify (${check.reasons.join(",")})`);
    process.exit(2);
  }
  // Each site publishes its public half and not its signing key: the four deployed origins sign
  // with a key that lives outside this repository, and their peers pin that half. So a checkout
  // without `sites/<site>/keys/private.pem` serves the pages and the read-only documents, and says
  // which endpoints are off, instead of dying on a missing file.
  const keyPath = join(siteDir, "keys", "private.pem");
  const signed = existsSync(keyPath);
  const privatePem = signed ? readFileSync(keyPath, "utf8") : null;
  if (!signed) {
    console.log(`site ${slug}: no site key in this checkout — serving pages and read-only documents only; /v1/invoke and /demo/settle answer 503. See README, "Run the four sites locally".`);
  }
  manifest.__privatePem = privatePem;

  const peers = loadPeers(join(publicDir, ".well-known", "peers.json"));
  const outbound = signed
    ? new Outbound({
        agentId: config.agent_id,
        origin: config.origin,
        privatePem,
        keyId: manifest.manifest_sig.key_id,
        peers,
      })
    : null;

  const capabilities = [];
  for (const name of config.capabilities) {
    if (!MODULES[name]) throw new Error(`unknown capability ${name}`);
    const mod = await MODULES[name]();
    const methodDoc = JSON.parse(readFileSync(join(publicDir, "caps", `${name.replace(".", "-")}.method.json`), "utf8"));
    if (mod.bindMethod) mod.bindMethod(methodDoc);
    const entry = manifest.capabilities.find((cap) => cap.name === name);
    capabilities.push({
      name,
      version: mod.version,
      run: (body, ctx) => mod.run(body, { ...ctx, outbound }),
      methodDoc,
      methodHash: entry.method_hash,
      limits: entry.limits,
      recompute: mod.recomputeDoc || {
        entrypoint: `${config.origin}/v1/receipt/{id}`,
        command: "node awp/recompute.mjs <receipt.json>",
        note: "Re-running the same body reproduces output_hash; no private data is needed.",
      },
    });
  }

  const receipts = new Map();
  const invoker = signed
    ? new Invoker({
        site: { agentId: config.agent_id, origin: config.origin, slug, localEstimate: Boolean(config.local_estimate), localVerdict: Boolean(config.local_verdict) },
        manifest,
        peers,
        capabilities,
        nonces: new NonceStore(),
        rate: new RateWindow(),
        ledgerFile: join(stateDir, "ledger.jsonl"),
        receipts,
      })
    : null;

  const send = (req, res, status, body, extra = {}) => {
    const isText = typeof body === "string";
    res.writeHead(status, { "Content-Type": isText ? "text/html; charset=utf-8" : "application/json", ...cors(req), ...extra });
    res.end(isText ? body : JSON.stringify(body, null, 2));
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 512 * 1024) { reject(new Error("payload_too_large")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve({ raw: Buffer.concat(chunks) }));
    req.on("error", reject);
  });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const path = url.pathname;

    if (req.method === "OPTIONS") { res.writeHead(204, cors(req)); res.end(); return; }

    if (req.method === "GET" && path === "/.well-known/agent.json") {
      const body = { ...manifest };
      delete body.__privatePem;
      send(req, res, 200, body, { "Access-Control-Allow-Origin": "*" });
      return;
    }
    if (req.method === "GET" && path === "/.well-known/peers.json") {
      send(req, res, 200, JSON.parse(readFileSync(join(publicDir, ".well-known", "peers.json"), "utf8")), { "Access-Control-Allow-Origin": "*" });
      return;
    }
    if (req.method === "GET" && path === "/v1/health") {
      send(req, res, 200, { awp_version: "0.1", slug, origin: config.origin, capabilities: config.capabilities, uptime_s: Math.round(process.uptime()) });
      return;
    }
    if (req.method === "GET" && path === "/spec/AWP-0.1.md") {
      const file = join(HERE, "spec", "AWP-0.1.md");
      if (!existsSync(file)) { send(req, res, 404, { code: "not_found" }); return; }
      res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", ...cors(req) });
      res.end(readFileSync(file, "utf8"));
      return;
    }
    if (req.method === "GET" && path.startsWith("/caps/")) {
      const name = path.slice("/caps/".length).replace(/[^a-zA-Z0-9.\-_]/g, "");
      const file = join(publicDir, "caps", name);
      if (!existsSync(file)) { send(req, res, 404, { code: "not_found" }); return; }
      send(req, res, 200, JSON.parse(readFileSync(file, "utf8")));
      return;
    }
    if (req.method === "GET" && path.startsWith("/v1/receipt/")) {
      const id = path.split("/").pop();
      if (!/^rc_[a-z0-9]+$/.test(id)) { send(req, res, 400, { code: "receipt_id_malformed" }); return; }
      const stored = receipts.get(id) || (existsSync(join(stateDir, "receipts", `${id}.json`)) ? JSON.parse(readFileSync(join(stateDir, "receipts", `${id}.json`), "utf8")) : null);
      if (!stored) { send(req, res, 404, { code: "receipt_not_found" }); return; }
      send(req, res, 200, stored, { "Access-Control-Allow-Origin": "*" });
      return;
    }
    if (req.method === "POST" && path === "/v1/invoke") {
      if (!invoker) {
        send(req, res, 503, {
          awp_version: "0.1",
          status: 503,
          code: "no_site_key",
          detail: `this checkout has no sites/${slug}/keys/private.pem, so ${slug} cannot sign a receipt; the four deployed origins sign with keys the repository does not publish`,
        });
        return;
      }
      let parsed;
      let raw;
      try {
        const body = await readBody(req);
        raw = body.raw;
        parsed = JSON.parse(raw.toString("utf8"));
      } catch (error) {
        const tooBig = error.message === "payload_too_large";
        send(req, res, tooBig ? 413 : 400, { awp_version: "0.1", status: tooBig ? 413 : 400, code: tooBig ? "payload_too_large" : "envelope_malformed" });
        return;
      }
      let result;
      try {
        result = await invoker.handle(parsed, raw);
      } catch (error) {
        console.error(`invoke failed on ${slug}:`, error);
        send(req, res, 500, { awp_version: "0.1", status: 500, code: "internal_error", detail: String(error && error.message) });
        return;
      }
      if (result.body && result.body.receipt) {
        receipts.set(result.body.receipt.receipt_id, result.body.receipt);
        writeFileSync(join(stateDir, "receipts", `${result.body.receipt.receipt_id}.json`), JSON.stringify(result.body.receipt, null, 2), "utf8");
      }
      send(req, res, result.status, result.body, result.headers || {});
      return;
    }

    // The proof page's backend: this site calls itself over HTTP with its own key, so the answer
    // the visitor sees is an ordinary AWP receipt from the ordinary pipeline — not a shortcut.
    if (req.method === "POST" && path === "/demo/settle") {
      if (!outbound) {
        send(req, res, 503, {
          code: "no_site_key",
          detail: `this checkout has no sites/${slug}/keys/private.pem, so the desk cannot make its own signed call here; the captured evidence on /proof.html still verifies`,
        });
        return;
      }
      if (!config.capabilities.includes("quote.chain")) { send(req, res, 404, { code: "capability_not_declared" }); return; }
      let parsed;
      try {
        const raw = (await readBody(req)).raw;
        parsed = JSON.parse(raw.toString("utf8"));
      } catch (error) {
        send(req, res, 400, { code: error.message === "payload_too_large" ? "payload_too_large" : "envelope_malformed" });
        return;
      }
      try {
        const result = await outbound.call({
          origin: config.origin,
          capability: "quote.chain",
          body: { quote: parsed.quote, band_id: parsed.band_id || "band-phl-11", month: parsed.month || 11 },
        });
        send(req, res, 200, {
          status: "ok",
          output: result.response.output,
          receipt: result.response.receipt,
          hops: result.response.output.hops,
        });
      } catch (error) {
        send(req, res, 502, { code: "upstream_error", detail: String(error.message) });
      }
      return;
    }
    if (staticRoot) {
      let decoded = path;
      try { decoded = decodeURIComponent(path); } catch { send(req, res, 400, { code: "path_malformed" }); return; }
      let file = resolve(join(staticRoot, normalize(decoded).replace(/^([/\\])+/, "")));
      if (!file.startsWith(staticRoot)) { send(req, res, 403, { code: "outside_root" }); return; }
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (existsSync(file) && statSync(file).isFile()) {
        res.writeHead(200, { ...staticHeaders(file.slice(staticRoot.length).replace(/\\/g, "/")), ...cors(req) });
        res.end(readFileSync(file));
        return;
      }
    }
    if (path === "/") {
      // A site with no page of its own is still a site: point the human at the protocol text.
      res.writeHead(302, { Location: "/spec/AWP-0.1.md", ...cors(req) });
      res.end();
      return;
    }

    send(req, res, 404, { code: "not_found", path });
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`${slug} ${config.agent_id} on http://127.0.0.1:${port} caps=${config.capabilities.join(",")}`);
  });
}

main().catch((error) => { console.error(error); process.exit(1); });
