#!/usr/bin/env node
"use strict";
/**
 * Reconciliation & Public Edition Verification CLI (Part C — The Unprinted Edition & Release Gate)
 * Usage:
 *   node scripts/reconcile.cjs <hearingId> [--rebuild] [--require-complete]
 */

const { login, request } = require("./rehearsal.cjs");

async function main() {
  const args = process.argv.slice(2);
  const hearingId = args.find((a) => !a.startsWith("--")) || "harbour";
  const rebuildMissing = args.includes("--rebuild");
  const requireComplete = args.includes("--require-complete");

  const judge = await login("judge");
  const reconciliation = await request(
    `api/hearing/${hearingId}/reconcile`,
    judge,
    { rebuildMissing },
  );
  const edition = await request(`api/hearing/${hearingId}/bulletins`, judge);

  const output = {
    hearing: hearingId,
    editionStatus: edition.status,
    latestDecisionVersion: edition.latestDecisionVersion,
    highestContiguousVersion: edition.highestContiguousVersion,
    highestStoredVersion: edition.highestStoredVersion,
    oldestUnresolvedGap: edition.oldestUnresolvedGap,
    reconciliation,
  };

  console.log(JSON.stringify(output, null, 2));

  if (
    !reconciliation.consistent ||
    (requireComplete &&
      edition.highestContiguousVersion !== edition.latestDecisionVersion)
  ) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}

module.exports = { main };
