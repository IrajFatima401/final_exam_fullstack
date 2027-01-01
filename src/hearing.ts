import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import {
  IsInt,
  IsString,
  IsIn,
  Matches,
  IsOptional,
  Length,
  Min,
  IsArray,
  IsBoolean,
  ArrayMaxSize,
} from "class-validator";
import {
  CharterIR,
  compileEffectiveRules,
  decodeWord,
  encodeWord,
  evaluateRegister,
  flipBit,
  captainsTest,
  exploreStart,
} from "./interpreter";
import { getActiveCharterIR } from "./logic";

export class Login {
  @IsIn(["clerk", "inspector", "judge"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}

export class RefreshRequest {
  @IsString() @Length(16, 256) refreshToken!: string;
}

export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "deliver", "seal", "publish"]) action!: string;
  @IsOptional() @IsInt() @Min(0) start?: number;
  @IsOptional() @IsString() letter?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  permits?: string[];
  @IsOptional() @IsBoolean() adverse?: boolean;
  @IsOptional() @IsString() @Length(0, 240) finding?: string;
}

export type ClosedCycleInfo = {
  earlierIndex: number;
  closingIndex: number;
  entryWord: string;
  cycleWords: string[];
};

export type State = {
  phase: string;
  version: number;
  letters: string[];
  trace: string[];
  deliveries?: string[];
  startIndex?: number;
  charterRevision?: string;
  permits?: string[];
  closedCycle?: ClosedCycleInfo | null;
  adverse?: boolean;
  finding?: string;
};

export function opening(): State {
  return {
    phase: "Closed",
    version: 0,
    letters: [],
    trace: [],
    deliveries: [],
    permits: [],
    closedCycle: null,
  };
}

/**
 * Validates that action-specific fields do not leak across unrelated actions
 * and produces a deterministic canonical payload string (including observed version)
 * for idempotency receipt verification.
 */
export function validateAndCanonicalizeCommand(c: Command): string {
  if (c.action === "open") {
    if (
      c.letter !== undefined ||
      c.adverse !== undefined ||
      c.finding !== undefined
    ) {
      throw new BadRequestException(
        "Payload contains fields disallowed for 'open'",
      );
    }
    return JSON.stringify({
      action: "open",
      version: c.version,
      start: c.start ?? 0,
      permits: [...(c.permits ?? [])].sort(),
    });
  }
  if (c.action === "deliver") {
    if (
      !c.letter ||
      c.start !== undefined ||
      c.permits !== undefined ||
      c.adverse !== undefined ||
      c.finding !== undefined
    ) {
      throw new BadRequestException(
        "Payload for 'deliver' requires 'letter' and forbids fields from other actions",
      );
    }
    return JSON.stringify({
      action: "deliver",
      version: c.version,
      letter: c.letter,
    });
  }
  if (c.action === "seal") {
    if (
      c.start !== undefined ||
      c.letter !== undefined ||
      c.permits !== undefined ||
      c.adverse !== undefined ||
      c.finding !== undefined
    ) {
      throw new BadRequestException(
        "Payload for 'seal' forbids extra action fields",
      );
    }
    return JSON.stringify({ action: "seal", version: c.version });
  }
  if (c.action === "publish") {
    if (
      c.start !== undefined ||
      c.letter !== undefined ||
      c.permits !== undefined
    ) {
      throw new BadRequestException(
        "Payload for 'publish' forbids open/deliver fields",
      );
    }
    return JSON.stringify({
      action: "publish",
      version: c.version,
      adverse: Boolean(c.adverse),
      finding: c.finding ?? "",
    });
  }
  throw new BadRequestException("Unknown command action");
}

export function requiredRoleForAction(action: string): string {
  return action === "seal"
    ? "inspector"
    : action === "publish"
      ? "judge"
      : "clerk";
}

export function decide(
  before: State,
  c: Command,
  actor: string,
  ir: CharterIR = getActiveCharterIR(),
): State {
  validateAndCanonicalizeCommand(c);

  if (actor !== requiredRoleForAction(c.action)) {
    throw new ForbiddenException(
      `Role '${actor}' lacks authority for '${c.action}' (requires '${requiredRoleForAction(c.action)}')`,
    );
  }
  if (before.phase === "Published") {
    throw new ConflictException("Published hearing is immutable");
  }
  if (before.version !== c.version) {
    throw new ConflictException(
      `Observed version ${c.version} conflicts with committed version ${before.version}; refresh the hearing`,
    );
  }

  const s: State = structuredClone(before);
  const pinnedPermits = s.permits ?? [];
  const rules = compileEffectiveRules(ir, pinnedPermits);

  if (c.action === "open" && s.phase === "Closed") {
    const startIdx = c.start ?? 0;
    const a = ir.starts[startIdx];
    if (!a) throw new BadRequestException("Unknown start");
    const openPermits = [...(c.permits ?? [])].sort();
    // Validate permits if supplied
    compileEffectiveRules(ir, openPermits);
    s.letters = [...a];
    s.trace = [encodeWord(ir.letters, a)];
    s.deliveries = [];
    s.startIndex = startIdx;
    s.charterRevision = ir.revisionHash;
    s.permits = openPermits;
    s.closedCycle = null;
    s.phase = "Active";
  } else if (c.action === "deliver" && s.phase === "Active") {
    const rep = evaluateRegister(ir, s.letters, rules);
    if (!c.letter || !rep.enabled.includes(c.letter)) {
      throw new BadRequestException(
        `No legal delivery available for '${String(c.letter)}' (enabled: ${rep.enabled.join(", ") || "none"})`,
      );
    }
    s.letters = flipBit(ir, s.letters, c.letter);
    const nextWord = encodeWord(ir.letters, s.letters);
    const earlierIndex = s.trace.indexOf(nextWord);
    s.trace.push(nextWord);
    s.deliveries = [...(s.deliveries ?? []), c.letter];
    if (earlierIndex !== -1) {
      s.closedCycle = {
        earlierIndex,
        closingIndex: s.trace.length - 1,
        entryWord: nextWord,
        cycleWords: s.trace.slice(earlierIndex),
      };
    } else {
      s.closedCycle = null;
    }
  } else if (c.action === "seal" && s.phase === "Active") {
    const rep = evaluateRegister(ir, s.letters, rules);
    const currentWord = s.trace.at(-1) ?? encodeWord(ir.letters, s.letters);
    const earlierIndex = s.trace.slice(0, -1).indexOf(currentWord);
    if (!rep.terminal && earlierIndex === -1) {
      throw new ConflictException(
        "Hearing is still active: current word is neither terminal nor repeated in this trace",
      );
    }
    if (earlierIndex !== -1) {
      s.closedCycle = {
        earlierIndex,
        closingIndex: s.trace.length - 1,
        entryWord: currentWord,
        cycleWords: s.trace.slice(earlierIndex),
      };
    }
    s.phase = "Sealed";
  } else if (c.action === "publish" && s.phase === "Sealed") {
    s.phase = "Published";
    if (c.adverse !== undefined) s.adverse = c.adverse;
    if (c.finding !== undefined) s.finding = c.finding;
  } else {
    throw new ConflictException(
      `Unavailable transition '${c.action}' in phase '${s.phase}'`,
    );
  }

  s.version++;
  return s;
}

export function view(s: State, ir: CharterIR = getActiveCharterIR()) {
  const rules = compileEffectiveRules(ir, s.permits ?? []);
  const rep = evaluateRegister(ir, s.letters, rules);
  const deliveryIndex = Math.max(0, s.trace.length - 1);
  return {
    ...s,
    ...rep,
    deliveryIndex,
    charterRevision: s.charterRevision ?? ir.revisionHash,
    title: ir.title,
  };
}

/**
 * Part B — Private Rehearsal Fork Common Register Finder.
 * Given an official successor word and an alternative fork successor word,
 * finds the earliest common reachable register minimising (distOfficial + distFork),
 * breaking ties by the register bit word in ASCII order.
 */
export function findEarliestCommonRegister(
  ir: CharterIR,
  officialSuccessorBits: string,
  forkSuccessorBits: string,
  permitIds: string[] = [],
) {
  const rules = compileEffectiveRules(ir, permitIds);

  function bfsFromWord(startBits: string) {
    const dist = new Map<string, number>([[startBits, 0]]);
    const pathLetters = new Map<string, string[]>([[startBits, []]]);
    const pathWords = new Map<string, string[]>([[startBits, [startBits]]]);
    const q = [startBits];

    for (let i = 0; i < q.length; i++) {
      const cur = q[i];
      const d = dist.get(cur)!;
      const rep = evaluateRegister(ir, cur, rules);
      for (const letter of [...rep.enabled].sort()) {
        const next = encodeWord(
          ir.letters,
          flipBit(ir, decodeWord(ir.letters, cur), letter),
        );
        const candLets = [...pathLetters.get(cur)!, letter];
        if (!dist.has(next)) {
          dist.set(next, d + 1);
          pathLetters.set(next, candLets);
          pathWords.set(next, [...pathWords.get(cur)!, next]);
          q.push(next);
        }
      }
    }
    return { dist, pathLetters, pathWords };
  }

  const b1 = bfsFromWord(officialSuccessorBits);
  const b2 = bfsFromWord(forkSuccessorBits);

  const common: {
    word: string;
    sumDistance: number;
    officialDist: number;
    forkDist: number;
    officialPath: { letters: string[]; words: string[] };
    forkPath: { letters: string[]; words: string[] };
  }[] = [];

  for (const [word, d1] of b1.dist.entries()) {
    if (b2.dist.has(word)) {
      const d2 = b2.dist.get(word)!;
      common.push({
        word,
        sumDistance: d1 + d2,
        officialDist: d1,
        forkDist: d2,
        officialPath: {
          letters: b1.pathLetters.get(word)!,
          words: b1.pathWords.get(word)!,
        },
        forkPath: {
          letters: b2.pathLetters.get(word)!,
          words: b2.pathWords.get(word)!,
        },
      });
    }
  }

  if (common.length === 0) {
    return {
      exists: false,
      message: `No common register is reachable from ${officialSuccessorBits} and ${forkSuccessorBits}.`,
      earliestCommon: null,
    };
  }

  common.sort(
    (a, b) => a.sumDistance - b.sumDistance || a.word.localeCompare(b.word),
  );
  return {
    exists: true,
    message: `Earliest common register ${common[0].word} reached with combined path length ${common[0].sumDistance}.`,
    earliestCommon: common[0],
  };
}

/**
 * Exhibit B1 — Printable Judicial Ruling Generator (strictly <= 150 words).
 * Distinguishes:
 *  1) what the clerk actually did,
 *  2) what any clerk could have done from that start, and
 *  3) what the authorship test permits the city to claim,
 * citing exact register bit words and decision versions.
 */
export function generatePrintableRuling(
  hearingId: string,
  state: State,
  ir: CharterIR,
): { rulingText: string; wordCount: number } {
  const startIdx = state.startIndex ?? 0;
  const startLetters = ir.starts[startIdx] ?? [];
  const rules = compileEffectiveRules(ir, state.permits ?? []);
  const graph = exploreStart(ir, startLetters, rules);
  const captain = captainsTest(ir, state.permits ?? []);
  const openWord = state.trace[0] ?? encodeWord(ir.letters, startLetters);
  const finalWord = state.trace.at(-1) ?? openWord;
  const finalRep = evaluateRegister(ir, finalWord, rules);
  const deliveriesCount = Math.max(0, state.trace.length - 1);

  const actualClause = state.closedCycle
    ? `In hearing '${hearingId}', opening at v1 placed ${openWord}; across ${deliveriesCount} deliveries the clerk reached ${finalWord} by v${state.version}, repeating index ${state.closedCycle.earlierIndex} and closing a non-terminating cycle.`
    : `In hearing '${hearingId}', opening at v1 placed ${openWord}; across ${deliveriesCount} deliveries the clerk reached ${finalWord} by v${state.version} (${finalRep.terminal ? "terminal" : "open"}).`;

  const possibleClause = graph.accepted
    ? `Across all legal schedules from ${openWord}, every clerk terminates within ${graph.longestRun?.length ?? 0} deliveries across ${graph.states.length} reachable states without alarm breach.`
    : `Across all legal schedules from ${openWord} (${graph.states.length} states), operational closure fails (${graph.cycle ? "cycle reachable" : ""}${graph.alarms.length ? ` breach at ${graph.alarms[0]}` : ""}${graph.unacceptableTerminals.length ? ` unacceptable terminal ${graph.unacceptableTerminals[0].bits}` : ""}).`;

  const authorshipClause = finalRep.grounded
    ? `Under the authorship test (${captain.category}: ${captain.groundedCount}/${captain.fixedCount} grounded), ${finalWord} is derivable from empty mail; the city may lawfully claim settlement.`
    : `Under the authorship test (${captain.category}: ${captain.groundedCount}/${captain.fixedCount} grounded), ${finalWord} leaves [${finalRep.proof.unexplained.join(", ") || "state"}] unauthored or unsettled; the tribunal records an adverse finding.`;

  const rulingText =
    `${actualClause} ${possibleClause} ${authorshipClause}`.trim();
  const wordCount = rulingText.split(/\s+/).filter(Boolean).length;
  return { rulingText, wordCount };
}
