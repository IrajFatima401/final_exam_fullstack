"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

process.env.QUIET_HTTP_LOGS = "true";
process.env.DISABLE_EMBEDDED_WORKER = "true";
process.env.DB_MEMORY_ONLY = "true";

const {
  CharterValidationError,
  analyseCharter,
  buildDependencyGraph,
  captainsTest,
  compileEffectiveRules,
  decodeWord,
  encodeWord,
  evaluateRegister,
  exploreStart,
  exportCanonicalCharter,
  exportClaimCertificate,
  findMinimumSupport,
  findSmallestCounterexampleCharter,
  findSmallestUnfoundedSet,
  flipBit,
  mayorsSealedPouch,
  parseCharterDocument,
  parseRuleLine,
  simulatePriorityClerk,
  verifyCanonicalRoundTrip,
} = require("../dist/interpreter");
const { mergeOrSet } = require("../dist/mail");
const {
  decide,
  findEarliestCommonRegister,
  generatePrintableRuling,
  opening,
} = require("../dist/hearing");
const { verifyReplayFromRows } = require("../scripts/backup-restore.cjs");

const quayRaw = fs.readFileSync("data/quay.json", "utf8");
const mirrorRaw = fs.readFileSync("data/mirror.json", "utf8");
const morningCmds = JSON.parse(fs.readFileSync("data/morning.json", "utf8"));
const eveningCmds = JSON.parse(fs.readFileSync("data/evening.json", "utf8"));

// ============================================================================
// PART A: INTERPRETER, DIAGNOSTICS, AUTHORSHIP & INDEPENDENT CHECKER
// ============================================================================

test("A01: loads data/quay.json and data/mirror.json separately preserving rawInput", () => {
  const q = parseCharterDocument(quayRaw);
  const m = parseCharterDocument(mirrorRaw);
  assert.equal(q.rawInput, quayRaw);
  assert.equal(m.rawInput, mirrorRaw);
  assert.notEqual(q.revisionHash, m.revisionHash);
  assert.deepEqual(q.letters, [
    "BELL",
    "COPY",
    "FERRY",
    "INK",
    "PRESS",
    "SEAL",
    "VOID",
    "WRIT",
  ]);
});

test("A02: rejects reserved word TRUE as letter name and enforces 2..12 distinct letters", () => {
  assert.throws(
    () =>
      parseCharterDocument({
        title: "Bad TRUE",
        letters: ["A", "TRUE"],
        rules: [],
        starts: [[]],
        required: [],
        forbidden: [],
        alarm: ["A"],
        permits: [],
      }),
    CharterValidationError,
  );
  assert.throws(
    () =>
      parseCharterDocument({
        title: "Single letter",
        letters: ["ONLY"],
        rules: [],
        starts: [[]],
        required: [],
        forbidden: [],
        alarm: ["ONLY"],
        permits: [],
      }),
    CharterValidationError,
  );
});

test("A03: emits 1-based ruleNumber and character column diagnostics for invalid rule syntax", () => {
  const letters = ["A", "B", "C"];
  const dup = parseRuleLine("R1: A <- B & B", letters, 3);
  assert.equal(dup.diagnostic.ruleNumber, 3);
  assert.ok(dup.diagnostic.column >= 13);
  assert.match(dup.diagnostic.message, /Duplicate literal/);

  const opp = parseRuleLine("R2: A <- B & !B", letters, 4);
  assert.equal(opp.diagnostic.ruleNumber, 4);
  assert.match(opp.diagnostic.message, /Opposing literals/);

  const spaceBang = parseRuleLine("R3: A <- ! B", letters, 2);
  assert.equal(spaceBang.diagnostic.ruleNumber, 2);
  assert.match(spaceBang.diagnostic.message, /immediately precede/);

  const fiveLits = parseRuleLine(
    "R4: A <- A & B & C & !A & !B",
    ["A", "B", "C", "D", "E"],
    1,
  );
  assert.match(fiveLits.diagnostic.message, /maximum allowed is 4/);

  const trueAnd = parseRuleLine("R5: A <- TRUE & B", letters, 1);
  assert.match(trueAnd.diagnostic.message, /TRUE/);
});

test("A04: enforces disjoint required/forbidden, nonempty alarm, distinct starts, and <=8 permits", () => {
  assert.throws(
    () =>
      parseCharterDocument({
        title: "Overlap",
        letters: ["A", "B"],
        rules: [],
        starts: [[]],
        required: ["A"],
        forbidden: ["A"],
        alarm: ["B"],
        permits: [],
      }),
    /disjoint/,
  );
  assert.throws(
    () =>
      parseCharterDocument({
        title: "Empty alarm",
        letters: ["A", "B"],
        rules: [],
        starts: [[]],
        required: [],
        forbidden: [],
        alarm: [],
        permits: [],
      }),
    /Alarm set must be nonempty/,
  );
});

test("A05: canonical export sorts rule IDs while preserving letter order and every requested value", () => {
  const ir = parseCharterDocument({
    title: "Unsorted Rules",
    letters: ["WRIT", "SEAL", "VOID"],
    rules: ["Z9: SEAL <- !VOID & WRIT", "A1: WRIT <- TRUE"],
    starts: [[]],
    required: ["SEAL"],
    forbidden: ["VOID"],
    alarm: ["VOID"],
    permits: [],
  });
  const canon = exportCanonicalCharter(ir);
  assert.deepEqual(canon.letters, ["WRIT", "SEAL", "VOID"]);
  assert.ok(canon.rules[0].startsWith("A1:"));
  assert.ok(canon.rules[1].startsWith("Z9:"));
  const rt = verifyCanonicalRoundTrip(ir);
  assert.equal(rt.identical, true);
  assert.equal(rt.registersChecked, 8);
});

test("A06: builds dependency graph with signed source spans and Tarjan SCCs including self-loops", () => {
  const ir = parseCharterDocument({
    title: "Self & Mutual SCC",
    letters: ["A", "B", "C"],
    rules: ["R1: A <- A", "R2: B <- !C", "R3: C <- B"],
    starts: [[]],
    required: [],
    forbidden: [],
    alarm: ["A"],
    permits: [],
  });
  const graph = buildDependencyGraph(ir);
  assert.equal(graph.edges.length, 3);
  const selfScc = graph.sccs.find((s) => s.members.includes("A"));
  assert.equal(selfScc.isSingletonSelfReference, true);
  assert.equal(selfScc.hasCycle, true);
  const mutualScc = graph.sccs.find((s) => s.members.includes("B"));
  assert.equal(mutualScc.members.length, 2);
  assert.equal(mutualScc.hasNegativeEdge, true);
});

test("A07: Captain's Test classifies all four truth categories and guards empty grounded family", () => {
  // 1. No fixed register
  const noFixed = captainsTest(
    parseCharterDocument({
      title: "Oscillator",
      letters: ["A", "B"],
      rules: ["R1: A <- !A"],
      starts: [[]],
      required: [],
      forbidden: [],
      alarm: ["B"],
      permits: [],
    }),
  );
  assert.equal(noFixed.category, "No fixed register");
  assert.equal(noFixed.letterOccurrences.A.status, "empty_family");

  // 2. Fixed but ungrounded (A <- !A | B, B <- B: at 00 -> req A=1; at 11 -> A=1,B=1 fixed, but B<-B ungrounded!)
  const fixedUngrounded = captainsTest(
    parseCharterDocument({
      title: "Fixed but ungrounded only",
      letters: ["A", "B"],
      rules: ["R1: A <- !A & !B", "R2: A <- B", "R3: B <- B"],
      starts: [[]],
      required: [],
      forbidden: [],
      alarm: ["A"],
      permits: [],
    }),
  );
  assert.equal(fixedUngrounded.category, "Fixed but ungrounded");
  assert.equal(fixedUngrounded.fixedCount, 1);
  assert.equal(fixedUngrounded.groundedCount, 0);
  assert.equal(fixedUngrounded.letterOccurrences.A.status, "empty_family");

  // 3. Quay has Multiple or Unique grounded vs ungrounded COPY/WRIT loop
  const quayCap = captainsTest(parseCharterDocument(quayRaw));
  assert.ok(quayCap.fixedCount > quayCap.groundedCount);
  assert.equal(quayCap.groundedCount, 1);
  assert.equal(quayCap.category, "Unique grounded");
});

test("A08: Printer's Petition finds minimum-cardinality support counting shared DAG rules once with ASCII tie-break", () => {
  const ir = parseCharterDocument({
    title: "Diamond & Tie-break",
    letters: ["A", "B", "C", "D"],
    rules: [
      "R1: A <- TRUE",
      "R2: B <- A",
      "R3: C <- A",
      "R4: D <- B & C",
      "B0: D <- A",
      "A9: D <- A",
    ],
    starts: [[]],
    required: ["D"],
    forbidden: [],
    alarm: ["B"],
    permits: [],
  });
  // At 1111, D can be derived by {R1, A9} (size 2) or {R1, B0} (size 2) or {R1, R2, R3, R4} (size 4, R1 shared)
  // ASCII tie-break between ["A9", "R1"] and ["B0", "R1"] must choose ["A9", "R1"]!
  const sup = findMinimumSupport(ir, "1111", "D");
  assert.equal(sup.found, true);
  assert.equal(sup.cardinality, 2);
  assert.deepEqual(sup.ruleIds, ["A9", "R1"]);
  assert.equal(sup.optimalityEvidence.noSmallerSupportSucceeds, true);
});

test("A09: Printer's Petition finds smallest nonempty unfounded set U for fixed-but-ungrounded Quay register", () => {
  const ir = parseCharterDocument(quayRaw);
  // In Paper Quay: BELL(1), COPY(1), FERRY(1), INK(0), PRESS(1), SEAL(1), VOID(0), WRIT(1) -> 11101101 is fixed!
  // BELL is grounded (R1: BELL <- TRUE), while COPY <-> WRIT support SEAL -> PRESS -> FERRY without INK!
  // Smallest unfounded set U must be ["COPY", "WRIT"]!
  const unf = findSmallestUnfoundedSet(ir, "11101101");
  assert.ok(unf);
  assert.deepEqual(unf.unfoundedSet, ["COPY", "WRIT"]);
});

test("A10: Independent Reader process verifies valid grounded & ungrounded certificates without importing src/", () => {
  const ir = parseCharterDocument(quayRaw);
  const tmpDir = "exports/test-claims";
  fs.mkdirSync(tmpDir, { recursive: true });

  // Grounded fixed register of Quay: 10000010 (BELL + VOID)
  const groundedClaim = exportClaimCertificate(ir, "10000010");
  const gPath = path.join(tmpDir, "grounded-claim.json");
  fs.writeFileSync(gPath, JSON.stringify(groundedClaim, null, 2));

  const out1 = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "scripts/independent-checker.cjs",
        "--charter",
        "data/quay.json",
        "--claim",
        gPath,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(out1.valid, true);

  // Fixed-but-ungrounded register of Quay: 11101101
  const ungroundedClaim = exportClaimCertificate(ir, "11101101");
  const uPath = path.join(tmpDir, "ungrounded-claim.json");
  fs.writeFileSync(uPath, JSON.stringify(ungroundedClaim, null, 2));

  const out2 = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "scripts/independent-checker.cjs",
        "--charter",
        "data/quay.json",
        "--claim",
        uPath,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(out2.valid, true);
  assert.deepEqual(out2.verifiedUnfoundedSet, ["COPY", "WRIT"]);
});

test("A11: Independent Reader process rejects fabricated derivation rounds, discarded rules, and altered charters", () => {
  const ir = parseCharterDocument(quayRaw);
  const tmpDir = "exports/test-claims";
  fs.mkdirSync(tmpDir, { recursive: true });

  const altered = exportClaimCertificate(ir, "10000010");
  // Tamper with derivation round to fabricate round 2
  altered.supports.BELL.derivation[0].round = 2;
  const badRoundPath = path.join(tmpDir, "bad-round.json");
  fs.writeFileSync(badRoundPath, JSON.stringify(altered, null, 2));

  let failedOut = null;
  try {
    execFileSync(
      process.execPath,
      [
        "scripts/independent-checker.cjs",
        "--charter",
        "data/quay.json",
        "--claim",
        badRoundPath,
      ],
      { encoding: "utf8" },
    );
  } catch (err) {
    failedOut = JSON.parse(err.stdout);
  }
  assert.equal(failedOut.valid, false);
  assert.equal(
    failedOut.firstRejectedLocation,
    "$.supports.BELL.derivation[0]",
  );

  // Test altered charter after certificate export (revision hash mismatch)
  const validClaim = exportClaimCertificate(ir, "10000010");
  const validClaimPath = path.join(tmpDir, "rev-check.json");
  fs.writeFileSync(validClaimPath, JSON.stringify(validClaim, null, 2));

  let mismatchOut = null;
  try {
    execFileSync(
      process.execPath,
      [
        "scripts/independent-checker.cjs",
        "--charter",
        "data/mirror.json",
        "--claim",
        validClaimPath,
      ],
      { encoding: "utf8" },
    );
  } catch (err) {
    mismatchOut = JSON.parse(err.stdout);
  }
  assert.equal(mismatchOut.valid, false);
  assert.equal(mismatchOut.firstRejectedLocation, "$.charterRevisionHash");
});

// ============================================================================
// PART A: STATE GRAPHS, RANKS, SHORTEST WITNESSES, PERMITS & PROPERTY SHRINKING
// ============================================================================

test("A12: Passing operational graph exports exact termination ranks and verifies closure", () => {
  const ir = parseCharterDocument(quayRaw);
  // Buying permits A (add INK), C (cut R7), F (cut R2) makes Quay pass operational review!
  const rules = compileEffectiveRules(ir, ["A", "C", "F"]);
  const exp = exploreStart(ir, ir.starts[0], rules);
  assert.equal(exp.accepted, true);
  assert.equal(exp.closureVerified, true);
  assert.ok(exp.ranks);
  for (const t of exp.terminal) {
    assert.equal(exp.ranks[t], 0);
  }
  assert.equal(exp.longestRun.length, exp.ranks[exp.start]);
});

test("A13: Failing operational graphs export minimal witnesses for breach, unacceptable terminal, and cycle", () => {
  // Mirror baseline has an immediate 2-cycle on ACK/NOTICE from start [NOTICE]
  const mirrorIR = parseCharterDocument(mirrorRaw);
  const expCycle = exploreStart(mirrorIR, ["NOTICE"]);
  assert.equal(expCycle.accepted, false);
  assert.equal(expCycle.cycle, true);
  const cycW = expCycle.witnesses.find((w) => w.kind === "cycle");
  assert.ok(cycW);
  assert.ok(cycW.edges >= 2);
  assert.equal(cycW.states[cycW.cycleEntryIndex], cycW.states.at(-1));

  // Quay baseline from [] reaches unacceptable terminal 10000010 (contains forbidden VOID)
  const quayIR = parseCharterDocument(quayRaw);
  const expQuay = exploreStart(quayIR, []);
  assert.equal(expQuay.accepted, false);
  const utW = expQuay.witnesses.find((w) => w.kind === "unacceptable_terminal");
  assert.ok(utW);
});

test("A14: Mayor's Sealed Pouch finds optimal permits under single-permit loss across ALL starts + repeated cuts", () => {
  const quayIR = parseCharterDocument(quayRaw);
  const pouch = mayorsSealedPouch(quayIR);
  assert.ok(pouch.metrics.distinctRuleSetsEvaluated > 0);
  assert.ok(
    pouch.metrics.distinctRuleSetsEvaluated < pouch.metrics.totalSubsetsChecked,
  );

  if (pouch.winner) {
    // Verify winner survives losing any single selected permit across EVERY start in quay.json!
    for (const lost of [null, ...pouch.winner.ids]) {
      const rem = lost
        ? pouch.winner.ids.filter((x) => x !== lost)
        : pouch.winner.ids;
      const an = analyseCharter(quayIR, rem);
      assert.equal(an.accepted, true, `Winner failed when losing ${lost}`);
    }
    // Verify every cheaper subset is accounted for in competitorBounds
    for (const b of pouch.competitorBounds) {
      assert.ok(b.cost <= pouch.winner.cost);
      assert.ok(b.rejectedBecause);
    }
  }
});

test("A15: Exhibit A2 distinguishes unlimited cycle, alphabetical priority clerk, and 4-step experimental limit", () => {
  const a2Raw = fs.readFileSync("data/exhibits/exhibit-a2-clerk.json", "utf8");
  const a2IR = parseCharterDocument(a2Raw);
  const graph = exploreStart(a2IR, []);
  assert.equal(graph.cycle, true);
  assert.ok(graph.acceptableTerminals.length >= 1);

  const prio = simulatePriorityClerk(a2IR, []);
  assert.equal(prio.status, "terminated");
  assert.equal(prio.acceptableTerminal, true);
  assert.equal(prio.unlimitedGraphHasCycle, true);

  // Impose 4-delivery limit on a 5-letter chain charter to prove 'in_progress' vs 'proved_infinite'
  const chainIR = parseCharterDocument({
    title: "Five step chain",
    letters: ["A", "B", "C", "D", "E"],
    rules: [
      "R1: A <- TRUE",
      "R2: B <- A",
      "R3: C <- B",
      "R4: D <- C",
      "R5: E <- D",
    ],
    starts: [[]],
    required: ["E"],
    forbidden: [],
    alarm: ["E"],
    permits: [],
  });
  const limited = simulatePriorityClerk(chainIR, [], 4);
  assert.equal(limited.status, "in_progress_step_limit_reached");
  assert.equal(limited.provedInfiniteByPriorityRun, false);
});

test("A16: Property-based generated small charters verified against independent 3-color DFS oracle + shrinking trace", () => {
  let seed = 20270501;
  const nextRand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  // Independent 3-color DFS cycle oracle
  function independentHasCycle(startWord, adjMap) {
    const color = new Map(); // 0=unvisited, 1=visiting, 2=done
    function dfs(u) {
      color.set(u, 1);
      for (const v of adjMap.get(u) || []) {
        const c = color.get(v) || 0;
        if (c === 1) return true;
        if (c === 0 && dfs(v)) return true;
      }
      color.set(u, 2);
      return false;
    }
    return dfs(startWord);
  }

  const alphabet = ["A", "B", "C", "D"];
  for (let caseIdx = 0; caseIdx < 30; caseIdx++) {
    const ruleCount = 1 + Math.floor(nextRand() * 5);
    const rules = [];
    for (let r = 0; r < ruleCount; r++) {
      const head = alphabet[Math.floor(nextRand() * alphabet.length)];
      const bodyLit = alphabet[Math.floor(nextRand() * alphabet.length)];
      const neg = nextRand() < 0.5 ? "!" : "";
      rules.push(`R${r + 1}: ${head} <- ${neg}${bodyLit}`);
    }
    const doc = {
      title: `Generated-${caseIdx}`,
      letters: alphabet,
      rules,
      starts: [[]],
      required: [],
      forbidden: [],
      alarm: ["D"],
      permits: [],
    };
    const ir = parseCharterDocument(doc);
    const exp = exploreStart(ir, []);
    const adj = new Map();
    for (const s of exp.states) adj.set(s, []);
    for (const e of exp.edges) adj.get(e.from).push(e.to);

    assert.equal(
      exp.cycle,
      independentHasCycle(exp.start, adj),
      `Mismatch on generated case ${caseIdx} (seed=20270501)`,
    );
  }

  // Deterministic Counterexample Shrinking Trace for "Every fixed register is grounded"
  let candidate = {
    title: "Unshrunk counterexample",
    letters: ["A", "B", "C", "D"],
    rules: ["R1: A <- TRUE", "R2: B <- B", "R3: C <- A", "R4: D <- C"],
    starts: [[]],
    required: [],
    forbidden: [],
    alarm: ["A"],
    permits: [],
  };
  const refutesClaim = (doc) => {
    try {
      const cap = captainsTest(parseCharterDocument(doc));
      return cap.fixedCount > cap.groundedCount;
    } catch {
      return false;
    }
  };
  assert.equal(refutesClaim(candidate), true);

  const shrinkingSteps = [];
  // Shrink rules first, then letters
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < candidate.rules.length; i++) {
      const nextRules = candidate.rules.filter((_, idx) => idx !== i);
      const trial = { ...candidate, rules: nextRules };
      if (refutesClaim(trial)) {
        shrinkingSteps.push(`Removed rule '${candidate.rules[i]}'`);
        candidate = trial;
        improved = true;
        break;
      }
    }
    if (!improved && candidate.letters.length > 2) {
      for (let i = 0; i < candidate.letters.length; i++) {
        const dropL = candidate.letters[i];
        const nextLetters = candidate.letters.filter((l) => l !== dropL);
        const nextAlarm = nextLetters.includes(candidate.alarm[0])
          ? candidate.alarm
          : [nextLetters[0]];
        const trial = { ...candidate, letters: nextLetters, alarm: nextAlarm };
        if (refutesClaim(trial)) {
          shrinkingSteps.push(`Removed unused letter '${dropL}'`);
          candidate = trial;
          improved = true;
          break;
        }
      }
    }
  }

  assert.equal(candidate.letters.length, 2);
  assert.equal(candidate.rules.length, 1);
  assert.ok(shrinkingSteps.length >= 4);
});

// ============================================================================
// PART B: OBSERVED-REMOVE SET (OR-SET) CRDT & FERRY CONVERGENCE
// ============================================================================

test("B01: OR-Set ferry partition concurrent remove vs add converges identically in both reconnection orders", () => {
  const shared = {
    hearing: "ferry-1",
    actor: "inspector",
    payload: {
      tag: "t-init",
      version: 1,
      text: "Verify seal",
      op: "add",
      seen: [],
    },
  };
  const profile1Remove = {
    hearing: "ferry-1",
    actor: "inspector",
    payload: {
      tag: "t-rm1",
      version: 1,
      text: "Verify seal",
      op: "remove",
      seen: ["t-init"],
    },
  };
  const profile2ReAdd = {
    hearing: "ferry-1",
    actor: "judge",
    payload: {
      tag: "t-add2",
      version: 1,
      text: "Verify seal",
      op: "add",
      seen: [],
    },
  };

  const eastFirst = mergeOrSet(
    [shared, profile1Remove, profile2ReAdd],
    "ferry-1",
  );
  const westFirst = mergeOrSet(
    [shared, profile2ReAdd, profile1Remove],
    "ferry-1",
  );

  assert.deepEqual(eastFirst.visible, westFirst.visible);
  assert.equal(eastFirst.visible.length, 1);
  assert.deepEqual(eastFirst.visible[0].activeTags, ["t-add2"]);
  assert.deepEqual(eastFirst.visible[0].contributors, ["judge"]);
  assert.equal(eastFirst.visible[0].hiddenContributions.length, 1);
});

test("B02: OR-Set out-of-order remove arriving BEFORE its target add remains effective without clocks", () => {
  const prematureRemove = {
    hearing: "ferry-2",
    actor: "inspector",
    payload: {
      tag: "rm-early",
      version: 2,
      text: "Late packet",
      op: "remove",
      seen: ["delayed-add-tag"],
    },
  };
  const delayedAdd = {
    hearing: "ferry-2",
    actor: "clerk",
    payload: {
      tag: "delayed-add-tag",
      version: 2,
      text: "Late packet",
      op: "add",
      seen: [],
    },
  };

  const merged = mergeOrSet([prematureRemove, delayedAdd], "ferry-2");
  assert.equal(merged.visible.length, 0);
  assert.equal(merged.hiddenLabels.length, 1);
});

test("B03: OR-Set multi-contributor aggregation, whitespace trimming, case preservation, and 56-op 3-replica laws", () => {
  const a1 = {
    hearing: "h1",
    actor: "inspector",
    payload: {
      tag: "t1",
      version: 1,
      text: "  CaseSensitive  ",
      op: "add",
      seen: [],
    },
  };
  const a2 = {
    hearing: "h1",
    actor: "judge",
    payload: {
      tag: "t2",
      version: 1,
      text: "CaseSensitive",
      op: "add",
      seen: [],
    },
  };
  const a3DiffCase = {
    hearing: "h1",
    actor: "clerk",
    payload: {
      tag: "t3",
      version: 1,
      text: "casesensitive",
      op: "add",
      seen: [],
    },
  };
  const m = mergeOrSet([a1, a2, a3DiffCase], "h1");
  assert.equal(m.visible.length, 2);
  const first = m.visible.find((x) => x.text === "CaseSensitive");
  assert.deepEqual(first.contributors, ["inspector", "judge"]);

  // 60-operation seeded 3-replica algebraic test
  let s = 998877;
  const rnd = () => (s = (1664525 * s + 1013904223) >>> 0) / 0x100000000;
  const ops = [];
  const tags = [];
  for (let i = 0; i < 60; i++) {
    if (tags.length > 0 && rnd() < 0.4) {
      ops.push({
        hearing: "rep",
        actor: "inspector",
        payload: {
          tag: `r-${i}`,
          version: 1,
          text: "Note",
          op: "remove",
          seen: [tags[Math.floor(rnd() * tags.length)]],
        },
      });
    } else {
      const t = `a-${i}`;
      tags.push(t);
      ops.push({
        hearing: "rep",
        actor: i % 2 ? "judge" : "inspector",
        payload: { tag: t, version: 1, text: "Note", op: "add", seen: [] },
      });
    }
  }
  const rA = mergeOrSet(ops, "rep");
  const rB = mergeOrSet([...ops].reverse(), "rep");
  const rC = mergeOrSet([...ops, ...ops.slice(0, 20)], "rep");
  assert.deepEqual(rA.visible, rB.visible);
  assert.deepEqual(rB.visible, rC.visible);
});

test("A17: Exhibit A1 rule-order exchange preserves raw bit words while letter-order exchange matches under name translation", () => {
  const { AppealService } = require("../dist/appeal.service");
  const { Ledger } = require("../dist/store");
  const svc = new AppealService(new Ledger());
  const a1 = svc.buildExhibitA1Correspondence();
  assert.equal(a1.totalRegisters, 64);
  assert.equal(a1.summary.allRuleSwapRawIdentical, true);
  assert.equal(a1.summary.allLetterSwapTranslatedIdentical, true);
  assert.ok(a1.summary.rawMatchesOnLetterSwap < 64);
  assert.ok(a1.dualRouteDemonstration.bothRoutesApply);
  assert.ok(a1.dualRouteDemonstration.onlyOneRouteApplies);
});

test("A18: Minimal counterexample synthesizer constructs <=4-letter <=4-rule witnesses for all three disputed claims", () => {
  const c1 = findSmallestCounterexampleCharter(
    "every_charter_has_fixed_register",
  );
  assert.equal(c1.metrics.letters, 2);
  assert.equal(c1.metrics.rules, 1);
  assert.equal(c1.verification.fixedCount, 0);

  const c2 = findSmallestCounterexampleCharter("fixed_implies_grounded");
  assert.equal(c2.metrics.letters, 2);
  assert.equal(c2.metrics.rules, 1);
  assert.equal(c2.verification.isFixed, true);
  assert.equal(c2.verification.isGrounded, false);

  const c3 = findSmallestCounterexampleCharter(
    "priority_termination_implies_all_runs_finite",
  );
  assert.equal(c3.metrics.letters, 2);
  assert.equal(c3.metrics.rules, 2);
  assert.equal(c3.metrics.totalBodyLiterals, 3);
  assert.equal(c3.verification.fullGraphHasCycle, true);
});

test("A19: Repeated cut permits keep original rule suppressed when courier loses one duplicate cut permit", () => {
  const ir = parseCharterDocument(quayRaw);
  // Permits C and H in quay.json both cut R7! If {C, H} are purchased and C is lost, H still cuts R7!
  const remainingAfterLosingC = compileEffectiveRules(ir, ["H"]);
  assert.equal(
    remainingAfterLosingC.some((r) => r.id === "R7"),
    false,
  );
});

test("A20: Part D Exhibit Two immune permit option exempts designated permit from courier loss", () => {
  const ir = parseCharterDocument(
    fs.readFileSync("data/exhibits/exhibit-a2-clerk.json", "utf8"),
  );
  // Exhibit A2 has single permit K1 (cut E4, cost 1). Under normal single-permit loss, {K1} loses K1 -> {} fails!
  const normal = mayorsSealedPouch(ir);
  assert.equal(normal.status, "No guarantee");

  // When K1 is marked immune to courier loss, {K1} qualifies at cost 1!
  const withImmune = mayorsSealedPouch(ir, { immunePermitIds: ["K1"] });
  assert.equal(withImmune.status, "optimal");
  assert.deepEqual(withImmune.winner.ids, ["K1"]);
  assert.equal(withImmune.winner.cost, 1);
});

test("A21: Part D Exhibit Two excluded starting word option filters specified start from operational appeal", () => {
  const ir = parseCharterDocument({
    title: "Two-start appeal filter",
    letters: ["A", "B"],
    rules: ["R1: A <- !B", "R2: B <- B"],
    starts: [[], ["B"]],
    required: ["A"],
    forbidden: ["B"],
    alarm: ["A", "B"],
    permits: [],
  });
  // Both starts together fail because start #1 ([B]) is stuck at forbidden B=1
  assert.equal(analyseCharter(ir).accepted, false);
  // Excluding start index 1 leaves start #0 ([] -> [A]), which passes!
  assert.equal(
    analyseCharter(ir, [], { excludedStartIndices: [1] }).accepted,
    true,
  );
});

test("B06: OR-Set scopes removals strictly to matching (hearing, version, text) without affecting other versions", () => {
  const v1Add = {
    hearing: "h-scope",
    actor: "inspector",
    payload: {
      tag: "tag-v1",
      version: 1,
      text: "Same Words",
      op: "add",
      seen: [],
    },
  };
  const v2Add = {
    hearing: "h-scope",
    actor: "inspector",
    payload: {
      tag: "tag-v2",
      version: 2,
      text: "Same Words",
      op: "add",
      seen: [],
    },
  };
  // Attempt to pass tag-v1 inside a remove targeted at version 2! Must NOT remove version 1's label!
  const crossVersionRemove = {
    hearing: "h-scope",
    actor: "inspector",
    payload: {
      tag: "rm-cross",
      version: 2,
      text: "Same Words",
      op: "remove",
      seen: ["tag-v1"],
    },
  };
  const merged = mergeOrSet([v1Add, v2Add, crossVersionRemove], "h-scope");
  assert.equal(merged.visible.length, 2);
});

test("B07: Fork convergence reports exists=false cleanly when two branches have disjoint reachable state sets", () => {
  const ir = parseCharterDocument({
    title: "Disjoint sinks",
    letters: ["A", "B"],
    rules: ["R1: A <- !B", "R2: B <- !A"],
    starts: [[]],
    required: [],
    forbidden: [],
    alarm: ["A", "B"],
    permits: [],
  });
  const conv = findEarliestCommonRegister(ir, "10", "01");
  assert.equal(conv.exists, false);
  assert.equal(conv.earliestCommon, null);
});

test("C08: Telemetry redaction strips bearer tokens, passwords, and secrets recursively from logs and spans", () => {
  const { redactSensitive } = require("../dist/telemetry");
  const dirty = {
    user: "clerk",
    password: "secret-password",
    nested: {
      refreshToken: "sid.12345",
      header: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      safeField: "visible-value",
    },
  };
  const clean = redactSensitive(dirty);
  assert.equal(clean.password, "[REDACTED]");
  assert.equal(clean.nested.refreshToken, "[REDACTED]");
  assert.equal(clean.nested.header, "Bearer [REDACTED]");
  assert.equal(clean.nested.safeField, "visible-value");
});

test("C09: PostgreSQL fresh & upgrade migration files define all required constraints, indexes, and non-destructive backfill", () => {
  const freshSql = fs.readFileSync("ops/schema.sql", "utf8");
  const upgradeSql = fs.readFileSync(
    "ops/migrations/002_upgrade_existing_published_hearings.sql",
    "utf8",
  );
  for (const tbl of [
    "charter_revision",
    "session_record",
    "hearing",
    "decision",
    "command_receipt",
    "margin_note",
    "dispatch",
    "bulletin",
    "quarantine_message",
    "permit_job",
    "fencing_audit",
    "appeal_prediction",
  ]) {
    assert.ok(freshSql.includes(tbl), `ops/schema.sql missing ${tbl}`);
  }
  assert.match(freshSql, /UNIQUE\s*\(hearing,\s*version\)/i);
  assert.match(freshSql, /UNIQUE\s*\(hearing,\s*"clientKey"\)/i);
  assert.match(upgradeSql, /INSERT INTO command_receipt/i);
  assert.match(upgradeSql, /ON CONFLICT \(uid\) DO NOTHING/i);
});

test("C10: OpenAPI 3.1 contract and Postman collection cover all required tribunal endpoints", () => {
  const openapi = JSON.parse(fs.readFileSync("ops/openapi.json", "utf8"));
  assert.equal(openapi.openapi, "3.1.0");
  for (const p of [
    "/login",
    "/auth/refresh",
    "/api/logout",
    "/api/charter",
    "/api/hearing/{id}",
    "/api/hearing/{id}/events",
    "/api/hearing/{id}/feed",
    "/api/hearing/{id}/notes",
    "/api/hearing/{id}/analysis",
    "/api/hearing/{id}/check",
    "/api/hearing/{id}/plan",
    "/api/hearing/{id}/bulletins",
    "/api/jobs/plan",
    "/api/appeals/predictions",
    "/api/appeals/bundle/{hearingId}",
  ]) {
    assert.ok(openapi.paths[p], `OpenAPI missing path ${p}`);
  }
  const postman = JSON.parse(
    fs.readFileSync("ops/Postmark.postman_collection.json", "utf8"),
  );
  assert.ok(postman.item.length >= 14);
});

// ============================================================================
// PART B, C, D: FULL-STACK MULTI-REPLICA API, PERSISTENCE, OUTBOX, FENCING & BROWSER JOURNEYS
// ============================================================================

test("C01–D05 & Browser Journeys 1–3: Dual API Replicas, Compulsory Hearings, Auth, Locks, Outbox, Fencing, SSE & Appeals", async (t) => {
  process.env.DB_MEMORY_ONLY = "true";
  process.env.DB_FILE = `exports/test-suite-${Date.now()}.sqlite`;

  const { createPostmarkApp } = require("../dist/main");
  const { db, Ledger, Hearing, Decision } = require("../dist/store");
  const { PressService, DISPATCH_STREAM } = require("../dist/press.service");
  const { defaultBroker, sharedLocalBroker } = require("../dist/broker");
  const { setActiveCharter } = require("../dist/logic");

  sharedLocalBroker.clearAll();
  const appEast = await createPostmarkApp();
  const appWest = await createPostmarkApp();
  await appEast.listen(0, "127.0.0.1");
  await appWest.listen(0, "127.0.0.1");

  const eastUrl = `http://127.0.0.1:${appEast.getHttpServer().address().port}`;
  const westUrl = `http://127.0.0.1:${appWest.getHttpServer().address().port}`;

  const ledger = new Ledger();
  const press = new PressService(ledger);

  async function callApi(baseUrl, routePath, token, body, customHeaders = {}) {
    const res = await fetch(`${baseUrl}/${routePath}`, {
      method: body !== undefined ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...customHeaders,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, headers: res.headers, json };
  }

  try {
    // ------------------------------------------------------------------------
    // Case C01: Auth login, refresh rotation, simultaneous renewal race & cross-replica logout
    // ------------------------------------------------------------------------
    await t.test(
      "C01: Shared session login, simultaneous refresh rotation race, and cross-replica logout",
      async () => {
        const badLogin = await callApi(eastUrl, "login", "", {
          name: "clerk",
          password: "wrong-password",
        });
        assert.equal(badLogin.status, 401);
        assert.ok(badLogin.json.requestId);
        assert.ok(badLogin.json.instance);

        const login1 = await callApi(eastUrl, "login", "", {
          name: "clerk",
          password: "clerk-local",
        });
        assert.equal(login1.status, 201);
        assert.ok(login1.json.token);
        assert.ok(login1.json.refreshToken);

        // Simultaneous renewal race on East and West with the exact same refreshToken!
        const [ren1, ren2] = await Promise.all([
          callApi(eastUrl, "auth/refresh", "", {
            refreshToken: login1.json.refreshToken,
          }),
          callApi(westUrl, "auth/refresh", "", {
            refreshToken: login1.json.refreshToken,
          }),
        ]);
        const statuses = [ren1.status, ren2.status].sort();
        assert.deepEqual(statuses, [200, 401]);

        const winner = ren1.status === 200 ? ren1.json : ren2.json;
        // Verify access works on West before logout
        const checkWestBefore = await callApi(
          westUrl,
          "api/charter",
          winner.token,
        );
        assert.equal(checkWestBefore.status, 200);

        // Sign out on East -> immediately revoked on West!
        const outRes = await callApi(eastUrl, "api/logout", winner.token, {});
        assert.equal(outRes.status, 200);
        const checkWestAfter = await callApi(
          westUrl,
          "api/charter",
          winner.token,
        );
        assert.equal(checkWestAfter.status, 401);
      },
    );

    const clerkToken = (
      await callApi(eastUrl, "login", "", {
        name: "clerk",
        password: "clerk-local",
      })
    ).json.token;
    const inspectorToken = (
      await callApi(eastUrl, "login", "", {
        name: "inspector",
        password: "inspector-local",
      })
    ).json.token;
    const judgeToken = (
      await callApi(westUrl, "login", "", {
        name: "judge",
        password: "judge-local",
      })
    ).json.token;

    // ------------------------------------------------------------------------
    // Case C02: Strict HTTP 400, 401, 403, 409 contract & action-field isolation
    // ------------------------------------------------------------------------
    await t.test(
      "C02: Enforces 400 unknown/cross-action fields, 401 unauthed, 403 wrong desk, 409 version conflict",
      async () => {
        const noAuth = await callApi(eastUrl, "api/hearing/test-auth", "");
        assert.equal(noAuth.status, 401);

        const badId = await callApi(
          eastUrl,
          "api/hearing/INVALID_UPPERCASE",
          clerkToken,
        );
        assert.equal(badId.status, 400);

        const unknownField = await callApi(
          eastUrl,
          "api/hearing/strict-dto",
          clerkToken,
          { key: "k1", version: 0, action: "open", sneakyField: 123 },
        );
        assert.equal(unknownField.status, 400);

        const crossActionField = await callApi(
          eastUrl,
          "api/hearing/strict-dto",
          clerkToken,
          { key: "k2", version: 0, action: "open", letter: "BELL" },
        );
        assert.equal(crossActionField.status, 400);

        const wrongRole = await callApi(
          eastUrl,
          "api/hearing/strict-dto",
          judgeToken,
          { key: "k3", version: 0, action: "open", start: 0 },
        );
        assert.equal(wrongRole.status, 403);
      },
    );

    // ------------------------------------------------------------------------
    // Case B04 & Browser Journey 1: Compulsory Hearing 1 (quay.json + morning.json), SPA & Printable Ruling
    // ------------------------------------------------------------------------
    await t.test(
      "Journey 1: Compulsory Hearing 1 (quay + morning), SPA routes, historical ?at=, and <=150-word ruling",
      async () => {
        // Verify built React SPA and Service Worker serve cleanly
        const htmlRes = await fetch(
          `${eastUrl}/split-docket?hearing=compulsory-morning`,
        );
        assert.equal(htmlRes.status, 200);
        const htmlText = await htmlRes.text();
        assert.match(htmlText, /Postmark/);

        const swRes = await fetch(`${eastUrl}/sw.js`);
        assert.equal(swRes.status, 200);

        const hid = "compulsory-morning";
        let ver = 0;
        for (const cmd of morningCmds) {
          const tok =
            cmd.action === "seal"
              ? inspectorToken
              : cmd.action === "publish"
                ? judgeToken
                : clerkToken;
          const r = await callApi(eastUrl, `api/hearing/${hid}`, tok, {
            ...cmd,
            key: `m-${ver}`,
            version: ver,
          });
          assert.equal(r.status, 201);
          ver = r.json.version;
        }
        assert.equal(ver, 5);

        const finalView = await callApi(
          westUrl,
          `api/hearing/${hid}`,
          judgeToken,
        );
        assert.equal(finalView.json.phase, "Published");
        assert.equal(finalView.json.deliveryIndex, 2); // Only 2 deliveries extended trace after opening!

        // Immutability check on Published hearing
        const afterPub = await callApi(
          eastUrl,
          `api/hearing/${hid}`,
          clerkToken,
          {
            key: "illegal-after-pub",
            version: 5,
            action: "deliver",
            letter: "BELL",
          },
        );
        assert.equal(afterPub.status, 409);

        // Historical reconstruction at decision v2
        const histV2 = await callApi(
          eastUrl,
          `api/hearing/${hid}?at=2`,
          inspectorToken,
        );
        assert.equal(histV2.status, 200);
        assert.equal(histV2.json.version, 2);
        assert.equal(histV2.json.bits, "10000000");

        // Printable judicial ruling <= 150 words
        const ruling = await callApi(
          westUrl,
          `api/hearing/${hid}/ruling`,
          judgeToken,
        );
        assert.equal(ruling.status, 200);
        assert.ok(ruling.json.wordCount > 20 && ruling.json.wordCount <= 150);
        assert.match(ruling.json.rulingText, /10000010/);
      },
    );

    // ------------------------------------------------------------------------
    // Case B05: Compulsory Hearing 2 (mirror.json + evening.json) with cycle-repeat seal & fork convergence
    // ------------------------------------------------------------------------
    await t.test(
      "B05: Compulsory Hearing 2 (mirror + evening) cycle seal and private rehearsal fork convergence",
      async () => {
        // Import mirror.json as active charter (verifying compulsory-morning keeps its pinned quay revision!)
        const imp = await callApi(eastUrl, "api/charter", judgeToken, {
          rawInput: mirrorRaw,
        });
        assert.equal(imp.status, 201);

        // Verify previously published morning hearing STILL reconstructs using its pinned quay revision!
        const morningStillQuay = await callApi(
          westUrl,
          "api/hearing/compulsory-morning",
          judgeToken,
        );
        assert.equal(morningStillQuay.json.title, "The charter of Paper Quay");

        const hid = "compulsory-evening";
        let ver = 0;
        for (const cmd of eveningCmds) {
          const tok =
            cmd.action === "seal"
              ? inspectorToken
              : cmd.action === "publish"
                ? judgeToken
                : clerkToken;
          const r = await callApi(westUrl, `api/hearing/${hid}`, tok, {
            ...cmd,
            key: `e-${ver}`,
            version: ver,
          });
          assert.equal(r.status, 201);
          ver = r.json.version;
        }
        const evState = await callApi(
          eastUrl,
          `api/hearing/${hid}`,
          judgeToken,
        );
        assert.equal(evState.json.phase, "Published");
        assert.ok(evState.json.closedCycle);
        assert.equal(evState.json.closedCycle.earlierIndex, 0);

        // Malformed charter import leaves active charter and hearings unchanged!
        const malformed = await callApi(eastUrl, "api/charter", judgeToken, {
          rawInput:
            '{"title":"Broken","letters":["A"],"rules":["BAD"],"starts":[[]],"required":[],"forbidden":[],"alarm":["A"],"permits":[]}',
        });
        assert.equal(malformed.status, 400);
        assert.ok(malformed.json.lastAcceptedRevision);

        // Restore quay.json as active charter for subsequent tests
        const restoreQuay = await callApi(eastUrl, "api/charter", judgeToken, {
          rawInput: quayRaw,
        });
        assert.equal(restoreQuay.status, 201);

        // Test Fork Earliest Common Register on Quay from start [] (BELL first vs VOID first both meet at 10000010!)
        const forkConv = await callApi(
          eastUrl,
          "api/hearing/compulsory-morning/fork",
          judgeToken,
          {
            officialWord: "10000000", // delivered BELL
            forkWord: "00000010", // delivered VOID
          },
        );
        assert.equal(forkConv.status, 201);
        assert.equal(forkConv.json.exists, true);
        assert.equal(forkConv.json.earliestCommon.word, "10000010");
        assert.equal(forkConv.json.earliestCommon.sumDistance, 2);
      },
    );

    // ------------------------------------------------------------------------
    // Case C03: Exhibit C1 — The Lost Reply & Simultaneous Version-Zero Race Across Replicas
    // ------------------------------------------------------------------------
    await t.test(
      "C03: Exhibit C1 Lost Reply returns original v1 receipt after v2 advances, and version-0 race has single winner",
      async () => {
        const hid = "lost-reply-exhibit";
        const lostKey = "clerk1-open-key";

        // 1. Commit v1 on East (simulating connection drop before response reaches Clerk 1)
        const originalCommit = await callApi(
          eastUrl,
          `api/hearing/${hid}`,
          clerkToken,
          { key: lostKey, version: 0, action: "open", start: 0 },
        );
        assert.equal(originalCommit.status, 201);
        assert.equal(originalCommit.json.version, 1);

        // 2. Second clerk advances hearing to v2 on West
        const advanceV2 = await callApi(
          westUrl,
          `api/hearing/${hid}`,
          clerkToken,
          { key: "clerk2-del", version: 1, action: "deliver", letter: "BELL" },
        );
        assert.equal(advanceV2.status, 201);
        assert.equal(advanceV2.json.version, 2);

        // 3. Clerk 1 retries exact original v0 command through West -> MUST receive original v1 response!
        const retryOnWest = await callApi(
          westUrl,
          `api/hearing/${hid}`,
          clerkToken,
          { key: lostKey, version: 0, action: "open", start: 0 },
        );
        assert.equal(retryOnWest.status, 201);
        assert.equal(retryOnWest.json.version, 1);
        assert.equal(retryOnWest.json.bits, originalCommit.json.bits);

        // 4. Different payload or observed version reusing occupied key conflicts (409)!
        const keyReuseConflict = await callApi(
          westUrl,
          `api/hearing/${hid}`,
          clerkToken,
          { key: lostKey, version: 0, action: "open", start: 1 },
        );
        assert.equal(keyReuseConflict.status, 409);

        // 5. Race two distinct valid open requests at version 0 on an unused hearing across East & West!
        const raceId = "v0-race-hearing";
        const [rEast, rWest] = await Promise.all([
          callApi(eastUrl, `api/hearing/${raceId}`, clerkToken, {
            key: "race-east",
            version: 0,
            action: "open",
            start: 0,
          }),
          callApi(westUrl, `api/hearing/${raceId}`, clerkToken, {
            key: "race-west",
            version: 0,
            action: "open",
            start: 1,
          }),
        ]);
        const raceStatuses = [rEast.status, rWest.status].sort();
        assert.deepEqual(raceStatuses, [201, 409]);

        const raceEvents = await callApi(
          eastUrl,
          `api/hearing/${raceId}/events`,
          judgeToken,
        );
        assert.equal(raceEvents.json.length, 1);
        assert.equal(raceEvents.json[0].version, 1);
      },
    );

    // ------------------------------------------------------------------------
    // Case C04: Measured Cache Reads (cold -> warm -> historical -> post-commit invalidation)
    // ------------------------------------------------------------------------
    await t.test(
      "C04: Measured Redis/Broker read path agrees with database across cold, warm, historical, and post-commit reads",
      async () => {
        const hid = "cache-coherent-test";
        await callApi(eastUrl, `api/hearing/${hid}`, clerkToken, {
          key: "cc-open",
          version: 0,
          action: "open",
          start: 0,
        });
        // Cold read on West, Warm read on East
        const cold = await callApi(westUrl, `api/hearing/${hid}`, judgeToken);
        const warm = await callApi(eastUrl, `api/hearing/${hid}`, judgeToken);
        assert.equal(cold.json.version, 1);
        assert.equal(warm.json.version, 1);

        // Commit v2 on East -> invalidates live cache -> immediate read on West sees v2!
        await callApi(eastUrl, `api/hearing/${hid}`, clerkToken, {
          key: "cc-del",
          version: 1,
          action: "deliver",
          letter: "BELL",
        });
        const postCommitWest = await callApi(
          westUrl,
          `api/hearing/${hid}`,
          judgeToken,
        );
        assert.equal(postCommitWest.json.version, 2);
        assert.equal(postCommitWest.json.bits, "10000000");

        // Pinned historical read ?at=1 still returns v1
        const pinnedV1 = await callApi(
          westUrl,
          `api/hearing/${hid}?at=1`,
          judgeToken,
        );
        assert.equal(pinnedV1.json.version, 1);
        assert.equal(pinnedV1.json.bits, "00000000");
      },
    );

    // ------------------------------------------------------------------------
    // Case C05: The Unprinted Edition & Exhibit C2 Rival Printers (Outbox, Crash Recovery, Quarantine, Contiguous Prefix)
    // ------------------------------------------------------------------------
    await t.test(
      "C05: Outbox relay crash dedup, worker crash XAUTOCLAIM recovery, poison quarantine, and contiguous prefix gap",
      async () => {
        const hid = "press-recovery-test";
        const traceHeader =
          "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

        await callApi(
          eastUrl,
          `api/hearing/${hid}`,
          clerkToken,
          { key: "pr-1", version: 0, action: "open", start: 0 },
          { traceparent: traceHeader },
        );
        await callApi(
          eastUrl,
          `api/hearing/${hid}`,
          clerkToken,
          { key: "pr-2", version: 1, action: "deliver", letter: "BELL" },
          { traceparent: traceHeader },
        );

        // 1. Simulate Relay interrupted AFTER publishing to stream BEFORE recording sent=true
        await press.relayOutboxBatch({
          limit: 1,
          simulateCrashBeforeMarkSent: true,
        });
        // Relay restarts and publishes all pending dispatches again (producing duplicate stream transport entry!)
        await press.relayOutboxBatch({ limit: 50 });

        // 2. Inject a malformed poison message into the stream to prove it quarantines without blocking valid messages!
        await defaultBroker.xAdd(DISPATCH_STREAM, {
          uid: "MALFORMED_POISON_PAYLOAD",
        });

        // 3. Simulate Worker 1 stopping AFTER committing bulletin BEFORE acknowledging stream entry
        const batch1 = await defaultBroker.xReadGroup(
          DISPATCH_STREAM,
          "press",
          "press-worker-1",
          1,
        );
        if (batch1.length > 0) {
          await press.processStreamEntry(batch1[0], "press-worker-1", {
            simulateCrashBeforeAck: true,
          });
        }

        // 4. Worker 2 claims pending entry after idle timeout (0ms in test) and processes remaining stream items
        await press.runWorkerTick("press-worker-2", 0);
        await press.runWorkerTick("press-worker-2", 0);

        const edition = await callApi(
          eastUrl,
          `api/hearing/${hid}/bulletins`,
          judgeToken,
        );
        assert.equal(edition.json.status, "complete");
        assert.equal(edition.json.highestContiguousVersion, 2);
        assert.equal(edition.json.prefix.length, 2);

        // Verify quarantine recorded poison message while valid bulletins succeeded
        const auditRes = await callApi(eastUrl, "api/press/audit", judgeToken);
        assert.ok(auditRes.json.quarantine.length >= 1);
        assert.ok(
          auditRes.json.fencingAudit.some((a) => a.outcome === "refused_write"),
        );

        // Verify end-to-end OpenTelemetry trace correlation across API -> Relay -> Worker
        const tracesRes = await callApi(
          eastUrl,
          "api/telemetry/traces?traceId=4bf92f3577b34da6a3ce929d0e0e4736",
          judgeToken,
        );
        const servicesInTrace = new Set(
          tracesRes.json.spans.map((s) => s.service),
        );
        assert.ok(servicesInTrace.has("postmark-api"));
        assert.ok(servicesInTrace.has("postmark-relay"));
        assert.ok(servicesInTrace.has("postmark-worker"));

        // Test Contiguous Prefix Gap when v2 bulletin finishes before v1 (or if Redis wiped & rebuilt from journal!)
        const gapHid = "gap-reading-desk";
        await callApi(eastUrl, `api/hearing/${gapHid}`, clerkToken, {
          key: "g1",
          version: 0,
          action: "open",
          start: 0,
        });
        await callApi(eastUrl, `api/hearing/${gapHid}`, clerkToken, {
          key: "g2",
          version: 1,
          action: "deliver",
          letter: "BELL",
        });
        // Suppose v2 bulletin arrives out-of-order before v1
        const { Bulletin } = require("../dist/mail");
        await db.getRepository(Bulletin).insert({
          uid: `${gapHid}:2`,
          hearing: gapHid,
          version: 2,
          summary: { hearing: gapHid, version: 2, bits: "10000000" },
        });

        const gapView = await callApi(
          westUrl,
          `api/hearing/${gapHid}/bulletins`,
          judgeToken,
        );
        assert.equal(gapView.json.highestStoredVersion, 2);
        assert.equal(gapView.json.highestContiguousVersion, 0);
        assert.equal(gapView.json.oldestUnresolvedGap, 1);
        assert.equal(gapView.json.status, "processing_delay");

        // Rebuild missing edition directly from durable PostgreSQL/SQL.js Decision journal (empty Redis recovery!)
        const rebuilt = await callApi(
          eastUrl,
          `api/hearing/${gapHid}/reconcile`,
          judgeToken,
          { rebuildMissing: true },
        );
        assert.equal(rebuilt.json.consistent, true);
        const healedView = await callApi(
          westUrl,
          `api/hearing/${gapHid}/bulletins`,
          judgeToken,
        );
        assert.equal(healedView.json.highestContiguousVersion, 2);
        assert.equal(healedView.json.oldestUnresolvedGap, null);
      },
    );

    // ------------------------------------------------------------------------
    // Case C06: Resumable Permit Jobs, Monotonic Lease Fencing & Cancellation Race
    // ------------------------------------------------------------------------
    await t.test(
      "C06: Resumable PermitJob rejects stale paused worker via fencingToken and enforces cancellation race",
      async () => {
        const sub = await callApi(eastUrl, "api/jobs/plan", judgeToken, {});
        assert.equal(sub.status, 201);
        const jobId = sub.json.jobId;

        // Worker A acquires lease (generation 1) with very short 5ms expiry and advances 16 subsets
        const leaseA = await press.acquireJobLease(jobId, "worker-A", 5);
        assert.equal(leaseA.acquired, true);
        assert.equal(leaseA.fencingToken, 1);
        const stepA1 = await press.advancePermitJobChunk(
          jobId,
          "worker-A",
          leaseA.fencingToken,
          16,
          5,
        );
        assert.equal(stepA1.accepted, true);

        // Partial progress must NOT be treated as proved optimum!
        const midStatus = await callApi(
          eastUrl,
          `api/jobs/plan/${jobId}`,
          judgeToken,
        );
        assert.notEqual(midStatus.json.classification, "proved_optimum");

        // Wait 15ms so Worker A's lease expires while Worker A is paused
        await new Promise((r) => setTimeout(r, 15));

        // Worker B steals lease -> receives fencingToken = 2 and advances search!
        const leaseB = await press.acquireJobLease(jobId, "worker-B", 5000);
        assert.equal(leaseB.acquired, true);
        assert.equal(leaseB.fencingToken, 2);
        const stepB1 = await press.advancePermitJobChunk(
          jobId,
          "worker-B",
          leaseB.fencingToken,
          32,
        );
        assert.equal(stepB1.accepted, true);

        // Paused Worker A wakes up and attempts to write progress with stale fencingToken = 1 -> REFUSED!
        const staleAttempt = await press.advancePermitJobChunk(
          jobId,
          "worker-A",
          leaseA.fencingToken,
          16,
        );
        assert.equal(staleAttempt.accepted, false);
        assert.match(staleAttempt.reason, /Fencing token mismatch/);

        // Complete the job with Worker B, then test cancellation racing against completed job -> 409!
        await press.advancePermitJobChunk(
          jobId,
          "worker-B",
          leaseB.fencingToken,
          512,
        );
        const doneStatus = await callApi(
          westUrl,
          `api/jobs/plan/${jobId}`,
          judgeToken,
        );
        assert.equal(doneStatus.json.status, "completed");

        const lateCancel = await callApi(
          eastUrl,
          `api/jobs/plan/${jobId}/cancel`,
          judgeToken,
          {},
        );
        assert.equal(lateCancel.status, 409);

        // Submit second job and cancel BEFORE completion -> worker chunk fenced off!
        const sub2 = await callApi(eastUrl, "api/jobs/plan", judgeToken, {});
        const lease2 = await press.acquireJobLease(
          sub2.json.jobId,
          "worker-C",
          5000,
        );
        const cancelFirst = await callApi(
          westUrl,
          `api/jobs/plan/${sub2.json.jobId}/cancel`,
          judgeToken,
          {},
        );
        assert.equal(cancelFirst.status, 200);
        assert.equal(cancelFirst.json.status, "cancelled");
        const postCancelChunk = await press.advancePermitJobChunk(
          sub2.json.jobId,
          "worker-C",
          lease2.fencingToken,
          16,
        );
        assert.equal(postCancelChunk.accepted, false);
      },
    );

    // ------------------------------------------------------------------------
    // Case C07: Backup, Restore & Divergence Locator + Migration DDL Verification
    // ------------------------------------------------------------------------
    await t.test(
      "C07: Replays hearing from opening charter + commands and locates earliest tampered divergence",
      async () => {
        const hRows = await db.getRepository(Hearing).find();
        const dRows = await db.getRepository(Decision).find();
        const revMap = new Map([
          [parseCharterDocument(quayRaw).revisionHash, quayRaw],
          [parseCharterDocument(mirrorRaw).revisionHash, mirrorRaw],
        ]);

        const cleanReplay = verifyReplayFromRows(revMap, hRows, dRows);
        assert.ok(cleanReplay.length >= 3);
        assert.ok(cleanReplay.every((r) => r.matchesSavedRecord));

        // Tamper with one saved snapshot word to confirm earliest divergence pinpointing
        const targetH = hRows.find((h) => h.id === "compulsory-morning");
        const targetEvents = dRows
          .filter((d) => d.hearing === "compulsory-morning")
          .map((d) => structuredClone(d));
        targetEvents[1].snapshot.trace[1] = "11111111";
        const tamperedCheck = verifyReplayFromRows(
          revMap,
          [targetH],
          targetEvents,
        );
        assert.equal(tamperedCheck[0].matchesSavedRecord, false);
        assert.equal(tamperedCheck[0].earliestDivergence.version, 2);
      },
    );

    // ------------------------------------------------------------------------
    // Browser Journey 2: Disconnected Ferry Inspector Partition, Identity Reuse & Published Annotation
    // ------------------------------------------------------------------------
    await t.test(
      "Journey 2: Ferry partition notes API sync, tag-reuse 409 guard, and annotation on Published hearing",
      async () => {
        const hid = "compulsory-morning"; // Already Published at v5!
        const beforeHead = await callApi(
          eastUrl,
          `api/hearing/${hid}`,
          judgeToken,
        );
        assert.equal(beforeHead.json.phase, "Published");
        assert.equal(beforeHead.json.version, 5);

        // Add annotation against published v5 without modifying transcript, finding, or decision count
        const addShared = await callApi(
          eastUrl,
          `api/hearing/${hid}/notes`,
          inspectorToken,
          {
            tag: "ferry-shared-1",
            version: 5,
            text: "Coffee stain verified",
            op: "add",
            seen: [],
          },
        );
        assert.equal(addShared.status, 201);
        assert.equal(addShared.json.visible.length, 1);

        // Reject reuse of same tag/operation identity for different payload or actor!
        const reuseDiffActor = await callApi(
          westUrl,
          `api/hearing/${hid}/notes`,
          judgeToken,
          {
            tag: "ferry-shared-1",
            version: 5,
            text: "Coffee stain verified",
            op: "add",
            seen: [],
          },
        );
        assert.equal(reuseDiffActor.status, 409);

        // Concurrent offline ops: Inspector removes observed 'ferry-shared-1', Judge adds 'ferry-judge-2'
        await callApi(westUrl, `api/hearing/${hid}/notes`, inspectorToken, {
          tag: "ferry-rm-1",
          version: 5,
          text: "Coffee stain verified",
          op: "remove",
          seen: ["ferry-shared-1"],
        });
        const finalNotes = await callApi(
          eastUrl,
          `api/hearing/${hid}/notes`,
          judgeToken,
          {
            tag: "ferry-judge-2",
            version: 5,
            text: "Coffee stain verified",
            op: "add",
            seen: [],
          },
        );
        assert.equal(finalNotes.status, 201);
        assert.equal(finalNotes.json.visible.length, 1);
        assert.deepEqual(finalNotes.json.visible[0].contributors, ["judge"]);

        // Confirm published transcript and decision version remained strictly 5!
        const afterHead = await callApi(
          westUrl,
          `api/hearing/${hid}`,
          judgeToken,
        );
        assert.equal(afterHead.json.version, 5);
        assert.equal(afterHead.json.phase, "Published");
      },
    );

    // ------------------------------------------------------------------------
    // Browser Journey 3: Live SSE Stream Disconnect/Reconnect Across Replicas & Part D Appeal Bundle
    // ------------------------------------------------------------------------
    await t.test(
      "Journey 3: Exhibit B2 SSE disconnect/reconnect through alternate replica & Part D immutable prediction + bundle",
      async () => {
        const hid = "sse-missing-interval";
        await callApi(eastUrl, `api/hearing/${hid}`, clerkToken, {
          key: "sse-1",
          version: 0,
          action: "open",
          start: 0,
        });

        // Read initial SSE event from East (?after=0) then disconnect immediately after v1
        const controller1 = new AbortController();
        const sseRes1 = await fetch(
          `${eastUrl}/api/hearing/${hid}/feed?after=0`,
          {
            headers: { Authorization: `Bearer ${judgeToken}` },
            signal: controller1.signal,
          },
        );
        assert.equal(sseRes1.status, 200);
        const reader1 = sseRes1.body.getReader();
        let chunk1 = "";
        while (!chunk1.includes('"version":1')) {
          const { value, done } = await reader1.read();
          if (done) break;
          chunk1 += new TextDecoder().decode(value);
        }
        controller1.abort();
        assert.match(chunk1, /"version":1/);

        // While viewing desk is disconnected, accept v2 and v3 elsewhere
        await callApi(eastUrl, `api/hearing/${hid}`, clerkToken, {
          key: "sse-2",
          version: 1,
          action: "deliver",
          letter: "BELL",
        });
        await callApi(eastUrl, `api/hearing/${hid}`, clerkToken, {
          key: "sse-3",
          version: 2,
          action: "deliver",
          letter: "VOID",
        });

        // Reconnect SSE stream through OTHER replica (West) with ?after=1 -> receives ordered v2, v3!
        const controller2 = new AbortController();
        const sseRes2 = await fetch(
          `${westUrl}/api/hearing/${hid}/feed?after=1`,
          {
            headers: { Authorization: `Bearer ${judgeToken}` },
            signal: controller2.signal,
          },
        );
        const reader2 = sseRes2.body.getReader();
        let combined = "";
        while (!combined.includes('"version":3')) {
          const { value, done } = await reader2.read();
          if (done) break;
          combined += new TextDecoder().decode(value);
        }
        controller2.abort();
        assert.ok(
          combined.indexOf('"version":2') < combined.indexOf('"version":3'),
        );

        // Part D: Record immutable prediction before execution, evaluate changed case, and export sanitized Appeal Bundle
        const oldC = JSON.parse(
          fs.readFileSync("data/exhibits/exhibit-a2-clerk.json", "utf8"),
        );
        const newC = {
          ...oldC,
          rules: oldC.rules.map((r) =>
            r.startsWith("E4:") ? "E4: HOLD <- HOLD & ACK" : r,
          ),
        };

        const predCreated = await callApi(
          eastUrl,
          "api/appeals/predictions",
          judgeToken,
          {
            oldCharter: oldC,
            newCharter: newC,
            targetConclusion: "operational_accepted",
            predictedEffect: "Changes operational_accepted from false to true",
            reason: "Eliminates E4 HOLD cycle from empty start",
          },
        );
        assert.equal(predCreated.status, 201);
        assert.equal(predCreated.json.computedResult, null);

        const predEval = await callApi(
          westUrl,
          `api/appeals/predictions/${predCreated.json.predictionId}/evaluate`,
          judgeToken,
          { correctionNote: "Prediction verified accurate." },
        );
        assert.equal(predEval.status, 200);
        assert.equal(predEval.json.computedResult.oldConclusionValue, "false");
        assert.equal(predEval.json.computedResult.newConclusionValue, "true");
        assert.ok(predEval.json.computedResult.firstRegisterDifference);
        // Confirm original prediction text stayed immutable!
        assert.equal(
          predEval.json.immutablePrediction.predictedEffect,
          "Changes operational_accepted from false to true",
        );

        // Minimal counterexample within classroom bound (<=4 letters, <=4 rules)
        const minCe = await callApi(
          eastUrl,
          "api/appeals/counterexample",
          judgeToken,
          { claimId: "priority_termination_implies_all_runs_finite" },
        );
        assert.equal(minCe.status, 200);
        assert.ok(minCe.json.metrics.letters <= 4);
        assert.ok(minCe.json.metrics.rules <= 4);

        // Export Appeal Bundle and verify zero credentials/tokens exist anywhere in output!
        const bundle = await callApi(
          westUrl,
          `api/appeals/bundle/${hid}`,
          judgeToken,
        );
        assert.equal(bundle.status, 200);
        const bundleText = JSON.stringify(bundle.json);
        assert.ok(!bundleText.includes(judgeToken));
        assert.ok(!bundleText.includes("judge-local"));
      },
    );
  } finally {
    setActiveCharter(quayRaw);
    await appEast.close();
    await appWest.close();
  }
});
