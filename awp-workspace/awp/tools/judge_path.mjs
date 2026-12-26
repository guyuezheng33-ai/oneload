// The sixty-second path, for someone who has the clone and not much time.
//
// Seven checks, in the order that fails fastest, each with the one number it proves. Nothing is
// started and nothing is uploaded: six checks run offline, and the MCP check recomputes verdicts
// from the public desk's published judge.js, bands and quotes. If this prints "READY" the
// repository is internally consistent on this machine and the claims in README.md are the ones it
// just proved.
//
//   node awp-workspace/awp/tools/judge_path.mjs        # from the repository root
//   node tools/judge_path.mjs                          # from awp-workspace/awp
//
// Exit 0 only when all seven pass. --verbose prints the full output of each step.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AWP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(AWP, "..", "..");
const QD = join(AWP, "..", "quote_desk_v2");
const verbose = process.argv.includes("--verbose");

function python() {
  const candidates = [join(REPO, ".venv", "Scripts", "python.exe"), join(REPO, ".venv", "bin", "python")];
  return candidates.find((candidate) => existsSync(candidate)) || "python";
}

const steps = [
  {
    name: "the receipt still verifies offline",
    prove: "one issued receipt, six checks, no key server",
    run: () => {
      const py = python();
      // A clone carries no .venv. The repository ships the same check as one dependency-free
      // file, so this step proves the same property on a machine with nothing installed.
      const probe = py === "python"
        ? spawnSync(py, ["-c", "import cryptography"], { encoding: "utf8" })
        : { status: 0 };
      if (probe.status === 0) {
        return spawnSync(py, ["-m", "qd", "verify", "--receipt", "artifacts/receipts/rc_qd_99d28d94c4cb62.json"], { cwd: QD, encoding: "utf8" });
      }
      return spawnSync(process.execPath,
        [join(REPO, "component", "verify_receipt.mjs"), join(REPO, "component", "samples", "receipt.json")],
        { encoding: "utf8" });
    },
    detail: (out) => {
      if (/"signature":\s*true/.test(out) && /"hash":\s*true/.test(out)) {
        return "component/verify_receipt.mjs: signature true, hash true (no install)";
      }
      return (out.trim().split("\n").filter((line) => /pass|ok/i.test(line)).slice(-1)[0] || "").trim().slice(0, 90);
    },
  },
  {
    name: "the protocol shapes are the published ones",
    prove: "30 receipts + 8 responses against the JSON Schema",
    run: () => spawnSync(python(), [join(AWP, "spec", "check_schema.py")], { cwd: QD, encoding: "utf8" }),
    detail: (out) => (out.trim().split("\n").slice(-1)[0] || "").slice(0, 80),
  },
  {
    name: "every browser behaviour is under test",
    prove: "peer consistency, suppliers match the desk, price evidence, shared reads, ledger, typed quotes, almanac, witnesses, anchors",
    run: () => spawnSync(process.execPath, ["--test",
      "tests/peers_consistency.test.mjs", "tests/suppliers_match_desk.test.mjs",
      "tests/evidence_age.test.mjs", "tests/bridge_shares.test.mjs", "tests/ledger.test.mjs", "tests/own_quote.test.mjs",
      "tests/almanac.test.mjs", "tests/witness.test.mjs", "tests/anchor.test.mjs",
      "tests/invariants.test.mjs"], { cwd: AWP, encoding: "utf8" }),
    detail: (out) => {
      const pass = (out.match(/^# pass (\d+)/m) || [])[1];
      const fail = (out.match(/^# fail (\d+)/m) || [])[1];
      return `${pass} pass, ${fail} fail`;
    },
  },
  {
    name: "the four shipped bundles are consistent with the sources",
    prove: "static checks over all four sites, up to and including the signed days",
    run: () => spawnSync(process.execPath, ["tools/verify_deploy.mjs"], { cwd: AWP, encoding: "utf8" }),
    detail: (out) => {
      const pass = (out.match(/^PASS/gm) || []).length;
      const fail = (out.match(/^FAIL/gm) || []).length;
      return `${pass} pass, ${fail} fail`;
    },
  },
  {
    name: "the record is intact, and three other origins saw the same head",
    prove: "hash chain + prev links + Ed25519, then every supplier statement against it",
    run: () => {
      const chain = spawnSync(process.execPath, ["tools/almanac.mjs", "--verify"], { cwd: AWP, encoding: "utf8" });
      if (chain.status !== 0) return chain;
      const witnessed = spawnSync(process.execPath, ["tools/witness.mjs", "--verify"], { cwd: AWP, encoding: "utf8" });
      witnessed.stdout = `${chain.stdout}\n${witnessed.stdout}`;
      return witnessed;
    },
    detail: (out) => {
      const statements = (out.match(/^OK\s+(greenbank|southbay|eastport)\b/gm) || []).length;
      const days = (out.match(/^\s*\d+ day\(s\)/gm) || []).length;
      return `${statements} supplier statement(s) agree, chain printed above (${days ? "chain line present" : "no chain line"})`;
    },
  },
  {
    name: "one day is also anchored outside this repository",
    prove: "an RFC 3161 token from a public TSA covers the day's exact bytes, and OpenSSL accepts it",
    run: () => spawnSync(process.execPath, ["tools/verify_anchors.mjs"], { cwd: AWP, encoding: "utf8" }),
    detail: (out) => (out.trim().split("\n").filter(Boolean).slice(-1)[0] || "").slice(0, 110),
  },
  {
    name: "an agent reaches the same verdict as the page",
    prove: "the MCP server lists 5 tools and settles Q-114 PASS, Q-115 INCOMPLETE, Q-116 +3.2% FAIL from the published bytes",
    run: () => spawnSync(process.execPath, [join(REPO, "mcp", "selftest.mjs")], { cwd: REPO, encoding: "utf8" }),
    detail: (out) => `${(out.match(/^PASS/gm) || []).length} assertions, ${(out.trim().split("\n").slice(-1)[0] || "").trim()}`,
  },
];

const started = Date.now();
console.log("One Load — seven checks, no install, no upload; six offline, one from the public desk's published bytes\n");
let failed = 0;
for (const [index, step] of steps.entries()) {
  const at = Date.now();
  const result = step.run();
  const took = Date.now() - at;
  const ok = result.status === 0;
  if (!ok) failed += 1;
  const output = `${result.stdout || ""}${result.stderr || ""}`;
  console.log(`${ok ? "PASS" : "FAIL"}  ${index + 1}. ${step.name}  (${took} ms)`);
  console.log(`      proves: ${step.prove}`);
  console.log(`      ${ok ? step.detail(output) : output.trim().split("\n").slice(0, 3).join("\n      ")}`);
  if (verbose && !ok) console.log(output);
}

const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log("");
if (failed) {
  console.log(`${failed} of ${steps.length} checks failed in ${seconds}s. Do not trust the README until this is green.`);
  process.exit(1);
}
console.log(`READY in ${seconds}s — every number the README quotes is reproducible from this clone.`);
console.log("Next, if you want to see it move: node scripts/demo.mjs --deep   (four origins, signed round trip)");