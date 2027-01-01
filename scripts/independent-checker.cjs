#!/usr/bin/env node
"use strict";
/**
 * Independent Reader (Part A — Two Kinds of Truth)
 * Runs in a separate OS process WITHOUT importing src/, dist/, evaluator, search engine, or derived tables.
 * Usage:
 *   node scripts/independent-checker.cjs --charter <charter.json> --claim <claim.json>
 */

const fs = require("node:fs");
const crypto = require("node:crypto");

function fail(location, reason, extra = {}) {
  return {
    valid: false,
    firstRejectedLocation: location,
    reason,
    ...extra,
  };
}

function parseRuleStandalone(raw, letters) {
  const trimmed = String(raw).trim();
  const m =
    /^([A-Z][A-Z0-9]{0,11})[ \t]*:[ \t]*([A-Z]{1,12})[ \t]*<-[ \t]*(.+)$/.exec(
      trimmed,
    );
  if (!m) throw new Error(`Invalid rule syntax: ${raw}`);
  const [, id, head, body] = m;
  if (!letters.includes(head)) throw new Error(`Unknown head ${head}`);
  if (body.trim() === "TRUE") return { id, head, pos: [], neg: [] };
  const parts = body.split("&").map((s) => s.trim());
  if (parts.length < 1 || parts.length > 4)
    throw new Error(`Invalid literal count in ${id}`);
  const pos = [];
  const neg = [];
  for (const p of parts) {
    if (p.startsWith("!")) {
      const l = p.slice(1);
      if (!letters.includes(l) || pos.includes(l) || neg.includes(l))
        throw new Error(`Invalid literal ${p}`);
      neg.push(l);
    } else {
      if (!letters.includes(p) || pos.includes(p) || neg.includes(p))
        throw new Error(`Invalid literal ${p}`);
      pos.push(p);
    }
  }
  return { id, head, pos, neg };
}

function canonicalHashStandalone(doc) {
  const letterIdx = new Map(doc.letters.map((l, i) => [l, i]));
  const parsedRules = doc.rules.map((r) => parseRuleStandalone(r, doc.letters));
  const sortedRules = [...parsedRules]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((r) => {
      if (r.pos.length === 0 && r.neg.length === 0)
        return `${r.id}: ${r.head} <- TRUE`;
      const p = [...r.pos].sort((a, b) => letterIdx.get(a) - letterIdx.get(b));
      const n = [...r.neg]
        .sort((a, b) => letterIdx.get(a) - letterIdx.get(b))
        .map((x) => `!${x}`);
      return `${r.id}: ${r.head} <- ${[...p, ...n].join(" & ")}`;
    });
  const sortSet = (arr) =>
    [...arr].sort((a, b) => letterIdx.get(a) - letterIdx.get(b));
  const sortedPermits = [...(doc.permits || [])]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((p) => ({
      id: p.id,
      cost: p.cost,
      ...(p.add ? { add: p.add } : {}),
      ...(p.cut ? { cut: p.cut } : {}),
      ...(p.immune ? { immune: true } : {}),
    }));
  const canon = {
    title: doc.title.trim(),
    letters: [...doc.letters],
    rules: sortedRules,
    starts: doc.starts.map(sortSet),
    required: sortSet(doc.required),
    forbidden: sortSet(doc.forbidden),
    alarm: sortSet(doc.alarm),
    permits: sortedPermits,
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canon))
    .digest("hex")
    .slice(0, 16);
}

function verifyClaim(charterDoc, claim) {
  if (!claim || typeof claim !== "object") {
    return fail("$", "Claim must be a JSON object");
  }
  const actualHash = canonicalHashStandalone(charterDoc);
  if (claim.charterRevisionHash !== actualHash) {
    return fail(
      "$.charterRevisionHash",
      `Certificate revision hash '${claim.charterRevisionHash}' does not match charter hash '${actualHash}' (a rule or declaration was modified after certificate export)`,
      {
        expectedRevisionHash: actualHash,
        claimRevisionHash: claim.charterRevisionHash,
      },
    );
  }

  const letters = charterDoc.letters;
  if (
    typeof claim.registerBits !== "string" ||
    claim.registerBits.length !== letters.length ||
    /[^01]/.test(claim.registerBits)
  ) {
    return fail("$.registerBits", "Invalid register bit word");
  }
  const present = letters.filter((_, i) => claim.registerBits[i] === "1");
  const presentSet = new Set(present);

  // Compile permits independently
  const permitIds = Array.isArray(claim.permits) ? claim.permits : [];
  const chosenPermits = [];
  for (let i = 0; i < permitIds.length; i++) {
    const p = (charterDoc.permits || []).find((x) => x.id === permitIds[i]);
    if (!p) return fail(`$.permits[${i}]`, `Unknown permit '${permitIds[i]}'`);
    chosenPermits.push(p);
  }
  const cutSet = new Set(chosenPermits.filter((p) => p.cut).map((p) => p.cut));
  const rules = charterDoc.rules
    .map((r) => parseRuleStandalone(r, letters))
    .filter((r) => !cutSet.has(r.id));
  for (const p of chosenPermits) {
    if (p.add) rules.push({ id: `+${p.id}`, head: p.add, pos: [], neg: [] });
  }

  // Verify register is fixed
  const firing = rules.filter(
    (r) =>
      r.pos.every((x) => presentSet.has(x)) &&
      r.neg.every((x) => !presentSet.has(x)),
  );
  const reqSet = new Set(firing.map((r) => r.head));
  for (const l of letters) {
    if (reqSet.has(l) !== presentSet.has(l)) {
      return fail(
        "$.registerBits",
        `Proposed register ${claim.registerBits} is not fixed (disagreement on '${l}')`,
      );
    }
  }

  // Compute surviving Gelfond-Lifschitz reduct independently
  const surviving = rules.filter((r) => !r.neg.some((n) => presentSet.has(n)));
  const survivingById = new Map(surviving.map((r) => [r.id, r]));

  const derived = new Set();
  for (;;) {
    let changed = false;
    for (const r of surviving) {
      if (!derived.has(r.head) && r.pos.every((x) => derived.has(x))) {
        derived.add(r.head);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const isGrounded =
    derived.size === presentSet.size &&
    [...presentSet].every((x) => derived.has(x));

  if (claim.claimType === "grounded") {
    if (!isGrounded) {
      return fail(
        "$.claimType",
        `Claim asserts grounded, but register ${claim.registerBits} has ungrounded letters`,
      );
    }
    if (!claim.supports || typeof claim.supports !== "object") {
      return fail("$.supports", "Missing supports map in grounded claim");
    }

    for (const letter of present) {
      const sup = claim.supports[letter];
      const baseLoc = `$.supports.${letter}`;
      if (!sup || !sup.found || !Array.isArray(sup.ruleIds)) {
        return fail(
          baseLoc,
          `Missing valid support record for present letter '${letter}'`,
        );
      }
      const subRules = [];
      const seenRuleIds = new Set();
      for (let i = 0; i < sup.ruleIds.length; i++) {
        const rid = sup.ruleIds[i];
        if (seenRuleIds.has(rid)) {
          return fail(
            `${baseLoc}.ruleIds[${i}]`,
            `Duplicate rule '${rid}' in support`,
          );
        }
        seenRuleIds.add(rid);
        if (!survivingById.has(rid)) {
          return fail(
            `${baseLoc}.ruleIds[${i}]`,
            `Support references discarded or unknown rule '${rid}'`,
          );
        }
        subRules.push(survivingById.get(rid));
      }

      if (sup.cardinality !== subRules.length) {
        return fail(
          `${baseLoc}.cardinality`,
          "Declared cardinality does not match ruleIds length",
        );
      }

      // Check claimed derivation rounds line-by-line to catch fabricated derivation rounds
      if (!Array.isArray(sup.derivation)) {
        return fail(`${baseLoc}.derivation`, "Missing derivation rounds array");
      }
      const simDerived = new Set();
      for (let rIdx = 0; rIdx < sup.derivation.length; rIdx++) {
        const roundEntry = sup.derivation[rIdx];
        const roundLoc = `${baseLoc}.derivation[${rIdx}]`;
        if (
          !roundEntry ||
          roundEntry.round !== rIdx + 1 ||
          !Array.isArray(roundEntry.added)
        ) {
          return fail(
            roundLoc,
            `Fabricated or out-of-sequence round number at index ${rIdx}`,
          );
        }
        // Compute genuine frontier derivable in this exact round from simDerived
        const genuinelyDerivable = new Map();
        for (const l of letters) {
          if (simDerived.has(l)) continue;
          const justifiers = subRules
            .filter(
              (sr) =>
                sr.head === l && sr.pos.every((req) => simDerived.has(req)),
            )
            .map((sr) => sr.id);
          if (justifiers.length > 0) genuinelyDerivable.set(l, justifiers);
        }
        if (roundEntry.added.length === 0) {
          return fail(roundLoc, "Empty derivation round is invalid");
        }
        for (let aIdx = 0; aIdx < roundEntry.added.length; aIdx++) {
          const item = roundEntry.added[aIdx];
          const itemLoc = `${roundLoc}.added[${aIdx}]`;
          if (!genuinelyDerivable.has(item.letter)) {
            return fail(
              itemLoc,
              `Fabricated derivation: '${item?.letter}' cannot be derived in round ${rIdx + 1} from prior rounds`,
            );
          }
          const expectedIds = genuinelyDerivable.get(item.letter);
          if (
            !Array.isArray(item.ruleIds) ||
            item.ruleIds.length === 0 ||
            !item.ruleIds.every((id) => expectedIds.includes(id))
          ) {
            return fail(
              `${itemLoc}.ruleIds`,
              `Invalid justifying ruleIds for '${item.letter}' in round ${rIdx + 1}`,
            );
          }
        }
        for (const item of roundEntry.added) simDerived.add(item.letter);
      }

      if (!simDerived.has(letter)) {
        return fail(
          `${baseLoc}.derivation`,
          `Support subset fails to derive '${letter}' from empty mail`,
        );
      }

      // Independently verify minimum cardinality + ASCII tie-break!
      const pool = [...surviving].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      );
      const derivesLetter = (subset) => {
        const d = new Set();
        for (;;) {
          let ch = false;
          for (const sr of subset) {
            if (!d.has(sr.head) && sr.pos.every((x) => d.has(x))) {
              d.add(sr.head);
              ch = true;
            }
          }
          if (!ch) break;
        }
        return d.has(letter);
      };

      for (let k = 1; k <= subRules.length; k++) {
        const combo = [];
        let foundBetter = null;
        const dfs = (start) => {
          if (foundBetter) return;
          if (combo.length === k) {
            const sub = combo.map((idx) => pool[idx]);
            if (derivesLetter(sub)) {
              const candIds = sub.map((x) => x.id);
              if (k < subRules.length) {
                foundBetter = candIds;
              } else {
                // Same size k: first hit in lexicographical order must match sorted claim ruleIds
                const claimSorted = [...sup.ruleIds].sort();
                if (JSON.stringify(candIds) !== JSON.stringify(claimSorted)) {
                  foundBetter = candIds;
                } else {
                  foundBetter = "MATCH";
                }
              }
            }
            return;
          }
          for (let i = start; i <= pool.length - (k - combo.length); i++) {
            combo.push(i);
            dfs(i + 1);
            combo.pop();
            if (foundBetter) return;
          }
        };
        dfs(0);
        if (foundBetter && foundBetter !== "MATCH") {
          return fail(
            `${baseLoc}.ruleIds`,
            `Claimed support [${sup.ruleIds.join(", ")}] is not minimal/canonical; better support [${foundBetter.join(", ")}] succeeds`,
          );
        }
      }
    }
    return {
      valid: true,
      revisionMatch: true,
      charterRevisionHash: actualHash,
      claimType: "grounded",
      verifiedLetters: present,
    };
  } else if (claim.claimType === "fixed_ungrounded") {
    if (isGrounded) {
      return fail(
        "$.claimType",
        `Claim asserts fixed_ungrounded, but register ${claim.registerBits} is grounded`,
      );
    }
    const unf = claim.unfounded;
    if (
      !unf ||
      !Array.isArray(unf.unfoundedSet) ||
      unf.unfoundedSet.length === 0
    ) {
      return fail(
        "$.unfounded.unfoundedSet",
        "Unfounded set U must be a nonempty array",
      );
    }
    const uArr = unf.unfoundedSet;
    const uSet = new Set(uArr);
    if (uSet.size !== uArr.length) {
      return fail(
        "$.unfounded.unfoundedSet",
        "Unfounded set U contains duplicate letters",
      );
    }
    for (let i = 0; i < uArr.length; i++) {
      if (!presentSet.has(uArr[i])) {
        return fail(
          `$.unfounded.unfoundedSet[${i}]`,
          `Letter '${uArr[i]}' in U is not present in register S`,
        );
      }
    }
    for (let i = 0; i < uArr.length; i++) {
      const member = uArr[i];
      const memberFiring = firing.filter((r) => r.head === member);
      for (const r of memberFiring) {
        if (!r.pos.some((req) => uSet.has(req))) {
          return fail(
            `$.unfounded.unfoundedSet[${i}]`,
            `Invalid circular explanation: firing rule '${r.id}' for '${member}' has no positive requirement in U`,
          );
        }
      }
    }

    // Verify minimality and tie-breaking of U
    const presentSorted = [...present].sort();
    for (let k = 1; k <= uArr.length; k++) {
      const combo = [];
      let bestU = null;
      const dfs = (start) => {
        if (bestU) return;
        if (combo.length === k) {
          const cand = combo.map((idx) => presentSorted[idx]);
          const candSet = new Set(cand);
          const ok = cand.every((m) =>
            firing
              .filter((r) => r.head === m)
              .every((r) => r.pos.some((req) => candSet.has(req))),
          );
          if (ok) bestU = cand;
          return;
        }
        for (
          let i = start;
          i <= presentSorted.length - (k - combo.length);
          i++
        ) {
          combo.push(i);
          dfs(i + 1);
          combo.pop();
          if (bestU) return;
        }
      };
      dfs(0);
      if (bestU) {
        if (
          k < uArr.length ||
          JSON.stringify(bestU) !== JSON.stringify([...uArr].sort())
        ) {
          return fail(
            "$.unfounded.unfoundedSet",
            `Unfounded set [${uArr.join(", ")}] is not smallest/canonical; expected [${bestU.join(", ")}]`,
          );
        }
      }
    }

    return {
      valid: true,
      revisionMatch: true,
      charterRevisionHash: actualHash,
      claimType: "fixed_ungrounded",
      verifiedUnfoundedSet: uArr,
    };
  }

  return fail("$.claimType", `Unknown claimType '${String(claim.claimType)}'`);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let charterPath = null;
  let claimPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--charter") charterPath = args[++i];
    else if (args[i] === "--claim") claimPath = args[++i];
  }
  if (!charterPath || !claimPath) {
    const fallbackCharter = args[0];
    const fallbackClaim = args[1];
    if (fallbackCharter && fallbackClaim) {
      charterPath = fallbackCharter;
      claimPath = fallbackClaim;
    } else {
      console.error(
        "Usage: node scripts/independent-checker.cjs --charter <file> --claim <file>",
      );
      process.exit(2);
    }
  }
  const charterDoc = JSON.parse(
    fs.readFileSync(charterPath, "utf8").replace(/^\uFEFF/, ""),
  );
  const claimDoc = JSON.parse(
    fs.readFileSync(claimPath, "utf8").replace(/^\uFEFF/, ""),
  );
  const verdict = verifyClaim(charterDoc, claimDoc);
  console.log(JSON.stringify(verdict, null, 2));
  process.exit(verdict.valid ? 0 : 1);
}

module.exports = { verifyClaim, canonicalHashStandalone };
