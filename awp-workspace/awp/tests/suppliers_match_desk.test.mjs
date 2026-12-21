// The three supplier origins publish exactly the quotes the desk holds for them: the same IDs and
// the same figures in the data their site action returns, on their page and in their assistant's
// instructions; and the desk describes and routes them the same way. What is compared, and why,
// is in tools/supplier_consistency.mjs, which tools/verify_deploy.mjs also runs.
//
// Run from the awp package:  npm test   (Node 22, zero dependencies)
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkSuppliers, SUPPLIERS } from "../tools/supplier_consistency.mjs";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "deploy", "public");
const results = await checkSuppliers(PUBLIC);

for (const group of [...SUPPLIERS.map((supplier) => supplier.site), "desk"]) {
  test(`${group}: agrees with the desk's board`, () => {
    const mine = results.filter((result) => result.group === group);
    assert.ok(mine.length > 0, `no checks ran for ${group}`);
    const failed = mine.filter((result) => !result.pass).map((result) => result.message);
    assert.deepEqual(failed, [], `\n  ${failed.join("\n  ")}`);
  });
}
