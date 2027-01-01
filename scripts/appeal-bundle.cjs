#!/usr/bin/env node
"use strict";
/**
 * Part D — Examiner's Record Sanitized Appeal Bundle CLI Exporter
 * Usage:
 *   node scripts/appeal-bundle.cjs [hearingId]
 */

const fs = require("node:fs");
const { login, request } = require("./rehearsal.cjs");

async function exportBundle() {
  const hearingId = process.argv[2] || "appeal-" + Date.now();
  const clerk = await login("clerk");
  const inspector = await login("inspector");
  const judge = await login("judge");

  // Ensure a clean reproducible appeal hearing exists if unopened
  const cur = await request(`api/hearing/${hearingId}`, clerk);
  if (cur.version === 0) {
    await request(`api/hearing/${hearingId}`, clerk, {
      key: `appeal-open-${hearingId}`,
      version: 0,
      action: "open",
      start: 0,
    });
    await request(`api/hearing/${hearingId}`, clerk, {
      key: `appeal-del1-${hearingId}`,
      version: 1,
      action: "deliver",
      letter: cur.enabled?.[0] || "BELL",
    });
  }

  // Record a canonical immutable prediction & evaluate it
  const exhibitA2 = JSON.parse(
    fs.readFileSync("data/exhibits/exhibit-a2-clerk.json", "utf8"),
  );
  const modifiedA2 = {
    ...exhibitA2,
    rules: exhibitA2.rules.map((r) =>
      r.startsWith("E4:") ? "E4: HOLD <- HOLD & ACK" : r,
    ),
  };

  const pred = await request("api/appeals/predictions", judge, {
    oldCharter: exhibitA2,
    newCharter: modifiedA2,
    targetConclusion: "operational_accepted",
    predictedEffect:
      "operational_accepted changes from false to true when rule E4 is removed",
    reason:
      "Rule E4 (HOLD <- !CHARTER & !HOLD & !ACK) is the sole entry into the 00000 <-> 00010 HOLD cycle; removing it forces deterministic grounding of CHARTER -> SEAL -> FERRY.",
  });
  await request(
    `api/appeals/predictions/${pred.predictionId}/evaluate`,
    judge,
    {},
  );

  const bundle = await request(`api/appeals/bundle/${hearingId}`, judge);
  fs.mkdirSync("docs/evidence", { recursive: true });
  const outPath = `docs/evidence/appeal_bundle_${hearingId}.json`;
  fs.writeFileSync(outPath, JSON.stringify(bundle, null, 2));
  console.log(
    JSON.stringify(
      { savedTo: outPath, hearingId, predictionId: pred.predictionId },
      null,
      2,
    ),
  );
}

if (require.main === module) {
  exportBundle().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}

module.exports = { exportBundle };
