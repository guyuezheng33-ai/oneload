#!/usr/bin/env node
// How continuous is the daily record, honestly.
//
//   node tools/chain_status.mjs
//   node tools/chain_status.mjs --strict      exit 1 if today is missing after 12:00 UTC
//   node tools/chain_status.mjs --json
//
// A missed day is not backfilled (the almanac refuses past days on purpose), so the record can be
// shorter than the calendar. The point of this tool is to say so out loud: which UTC days since day
// one have an entry, which are missing, and — when today is missing — whether the day is still open.
import { readFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const AWP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ALMANAC = join(AWP, "deploy", "public", "quote-desk", "almanac");

function utcDays(first, last) {
  const out = [];
  const at = new Date(`${first}T00:00:00Z`);
  const end = new Date(`${last}T00:00:00Z`);
  while (at <= end) {
    out.push(at.toISOString().slice(0, 10));
    at.setUTCDate(at.getUTCDate() + 1);
  }
  return out;
}

export function chainStatus({ dir = ALMANAC, now = new Date() } = {}) {
  const indexPath = join(dir, "index.json");
  if (!existsSync(indexPath)) return { days: 0, sealed: 0, expected: 0, missing: [], open: false, empty: true };
  const index = JSON.parse(readFileSync(indexPath, "utf8"));
  const dates = (index.days || []).map((d) => d.date);
  if (!dates.length) return { days: 0, sealed: 0, expected: 0, missing: [], open: false, empty: true };
  const today = now.toISOString().slice(0, 10);
  const sealed = new Set(dates);
  const expected = utcDays(dates[0], today);
  const missing = expected.filter((date) => !sealed.has(date));
  // Today is not "missed" until the day is over; it is just still open.
  const todaySealed = sealed.has(today);
  const open = !todaySealed;
  const missed = missing.filter((date) => date !== today);
  return {
    first: dates[0],
    last: dates[dates.length - 1],
    head: index.head,
    sealed: dates.length,
    expected: expected.length,
    missing,
    missed,
    today,
    todaySealed,
    open,
    inTime: now.getUTCHours() < 12,
  };
}

function main() {
  const args = process.argv.slice(2);
  const s = chainStatus();
  if (args.includes("--json")) {
    console.log(JSON.stringify(s, null, 2));
  } else if (s.empty) {
    console.log("no sealed day yet — the chain has not started");
  } else {
    const gaps = s.missed.length
      ? `missing ${s.missed.join(", ")} (not backfilled; the index keeps the gap)`
      : "no gaps";
    const today = s.todaySealed ? `today (${s.today}) is sealed` : `today (${s.today}) is still open`;
    console.log(`sealed ${s.sealed} of ${s.expected} UTC day(s) since ${s.first} · ${gaps} · ${today}`);
  }
  if (args.includes("--strict")) {
    const unsealedAfterNoon = !s.todaySealed && !s.inTime;
    if (s.missed.length || unsealedAfterNoon) {
      console.error("chain is not continuous today");
      process.exit(1);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) main();