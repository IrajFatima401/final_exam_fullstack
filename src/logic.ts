import { readFileSync } from "node:fs";
import { BadRequestException } from "@nestjs/common";
import {
  Charter,
  CharterIR,
  CharterValidationError,
  Permit,
  RuleIR,
  analyseCharter,
  captainsTest,
  compileEffectiveRules,
  computeDerivation,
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
  ruleFires,
  simulatePriorityClerk,
  verifyCanonicalRoundTrip,
  buildDependencyGraph,
} from "./interpreter";

export {
  Charter,
  CharterIR,
  CharterValidationError,
  Permit,
  RuleIR,
  analyseCharter,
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
  mayorsSealedPouch,
  parseCharterDocument,
  parseRuleLine,
  simulatePriorityClerk,
  verifyCanonicalRoundTrip,
  buildDependencyGraph,
};

export type Rule = { id: string; head: string; yes: string[]; no: string[] };

const initialRaw = readFileSync(
  process.env.CHARTER_FILE || "data/quay.json",
  "utf8",
);
let activeIR: CharterIR = parseCharterDocument(initialRaw);

export let charter: Charter = JSON.parse(initialRaw);

export function getActiveCharterIR(): CharterIR {
  return activeIR;
}

export function setActiveCharter(rawInput: string | Charter): CharterIR {
  const nextIR = parseCharterDocument(rawInput);
  activeIR = nextIR;
  charter = {
    title: nextIR.title,
    letters: [...nextIR.letters],
    rules: nextIR.rules.map((r) => r.raw),
    starts: nextIR.starts.map((s) => [...s]),
    required: [...nextIR.required],
    forbidden: [...nextIR.forbidden],
    alarm: [...nextIR.alarm],
    permits: nextIR.permits.map((p) => ({ ...p })),
  };
  return nextIR;
}

export function parse(line: string, ir: CharterIR = activeIR): RuleIR {
  const res = parseRuleLine(line, ir.letters, 1);
  if (res.diagnostic || !res.rule) {
    throw new BadRequestException({
      message: res.diagnostic?.message || "Invalid rule",
      diagnostics: res.diagnostic ? [res.diagnostic] : [],
    });
  }
  return res.rule;
}

export function compile(
  ids: string[] = [],
  ir: CharterIR = activeIR,
): RuleIR[] {
  try {
    return compileEffectiveRules(ir, ids);
  } catch (e) {
    if (e instanceof CharterValidationError) {
      throw new BadRequestException({
        message: e.message,
        diagnostics: e.diagnostics,
      });
    }
    throw e;
  }
}

export const key = (a: string[], ir: CharterIR = activeIR) =>
  encodeWord(ir.letters, a);

export const decode = (s: string, ir: CharterIR = activeIR) => {
  try {
    return decodeWord(ir.letters, s);
  } catch (e) {
    if (e instanceof CharterValidationError) {
      throw new BadRequestException({
        message: e.message,
        diagnostics: e.diagnostics,
      });
    }
    throw e;
  }
};

export function fires(r: Pick<Rule, "yes" | "no">, a: string[]) {
  return ruleFires(r, new Set(a));
}

export function enabled(
  a: string[],
  rules: RuleIR[],
  ir: CharterIR = activeIR,
) {
  return evaluateRegister(ir, a, rules).enabled;
}

export function flip(a: string[], l: string, ir: CharterIR = activeIR) {
  return flipBit(ir, a, l);
}

export function origin(a: string[], rules: RuleIR[], ir: CharterIR = activeIR) {
  return computeDerivation(ir.letters, rules, new Set(a));
}

export function report(a: string[], rules: RuleIR[], ir: CharterIR = activeIR) {
  return evaluateRegister(ir, a, rules);
}

export function catalogue(rules: RuleIR[], ir: CharterIR = activeIR) {
  const fixed = [];
  for (let i = 0; i < 2 ** ir.letters.length; i++) {
    const word = i.toString(2).padStart(ir.letters.length, "0");
    const rep = evaluateRegister(ir, word, rules);
    if (rep.terminal) fixed.push(rep);
  }
  return fixed;
}

export function explore(
  start: string[],
  rules: RuleIR[],
  ir: CharterIR = activeIR,
) {
  return exploreStart(ir, start, rules);
}

export function analyse(ids: string[] = [], ir: CharterIR = activeIR) {
  return analyseCharter(ir, ids);
}

export function plan(ir: CharterIR = activeIR) {
  const res = mayorsSealedPouch(ir);
  return res.qualifyingSets.map((q) => ({
    ids: q.ids,
    cost: q.cost,
    greatestRunLength: q.greatestRunLength,
    permitCount: q.permitCount,
  }));
}

export function fullPlan(
  ir: CharterIR = activeIR,
  options?: { immunePermitIds?: string[]; excludedStartIndices?: number[] },
) {
  return mayorsSealedPouch(ir, options);
}
