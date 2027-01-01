const fs = require("node:fs");
const [file = "data/quay.json", action = "summary", ...args] =
  process.argv.slice(2);
process.env.CHARTER_FILE = file;
const {
  parseCharterDocument,
  exportCanonicalCharter,
  verifyCanonicalRoundTrip,
  buildDependencyGraph,
  captainsTest,
  findMinimumSupport,
  findSmallestUnfoundedSet,
  exportClaimCertificate,
  mayorsSealedPouch,
  simulatePriorityClerk,
  findSmallestCounterexampleCharter,
} = require("../dist/interpreter");
const {
  charter,
  analyse,
  plan,
  fullPlan,
  compile,
  report,
  decode,
  parse,
} = require("../dist/logic");

const raw = fs.readFileSync(file, "utf8");
const ir = parseCharterDocument(raw);

function execute() {
  switch (action) {
    case "rules":
      return charter.rules.map((r) => parse(r, ir));
    case "canonical":
      return {
        canonical: exportCanonicalCharter(ir),
        roundTrip: verifyCanonicalRoundTrip(ir),
      };
    case "deps":
      return buildDependencyGraph(ir, compile(args, ir));
    case "captain":
      return captainsTest(ir, args);
    case "petition": {
      const [word, letter, ...ids] = args;
      if (!word || word.length !== charter.letters.length || /[^01]/.test(word))
        throw Error("Enter one bit per letter");
      if (letter) return findMinimumSupport(ir, word, letter, ids);
      return {
        certificate: exportClaimCertificate(ir, word, ids),
        unfounded: findSmallestUnfoundedSet(ir, word, ids),
      };
    }
    case "claim": {
      const [word, ...ids] = args;
      return exportClaimCertificate(ir, word, ids);
    }
    case "plan":
      return plan(ir);
    case "pouch":
      return mayorsSealedPouch(ir);
    case "priority": {
      const [startIdx = "0", limitArg] = args;
      const start = ir.starts[Number(startIdx)] || [];
      return simulatePriorityClerk(
        ir,
        start,
        limitArg !== undefined ? Number(limitArg) : undefined,
      );
    }
    case "counterexample": {
      const [claimId = "priority_termination_implies_all_runs_finite"] = args;
      return findSmallestCounterexampleCharter(claimId);
    }
    case "word": {
      const [word, ...ids] = args;
      if (!word || word.length !== charter.letters.length || /[^01]/.test(word))
        throw Error("Enter one bit per letter");
      return report(decode(word, ir), compile(ids, ir), ir);
    }
    case "graph":
      return analyse(args, ir);
    case "summary": {
      const { fixed, runs, accepted, classification, letterOccurrences } =
        analyse(args, ir);
      return {
        title: charter.title,
        revisionHash: ir.revisionHash,
        accepted,
        classification,
        letterOccurrences,
        fixed: fixed.map((v) => v.bits),
        runs: runs.map((r) => ({
          initial: r.start,
          states: r.states.length,
          transitions: r.edges.length,
          terminal: r.terminal,
          accepted: r.accepted,
          maxDepth: r.longestRun ? r.longestRun.length : r.depth,
          witnessKinds: r.witnesses.map((w) => w.kind),
        })),
      };
    }
    default:
      throw Error("Unknown action");
  }
}
console.log(JSON.stringify(execute(), null, 2));
