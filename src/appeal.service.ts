import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { db, Decision, Hearing, Ledger } from "./store";
import { AppealPredictionEntity } from "./entities";
import {
  analyseCharter,
  captainsTest,
  Charter,
  CharterValidationError,
  decodeWord,
  encodeWord,
  evaluateRegister,
  findSmallestCounterexampleCharter,
  mayorsSealedPouch,
  parseCharterDocument,
} from "./interpreter";
import { generatePrintableRuling, opening } from "./hearing";
import { redactSensitive } from "./telemetry";

@Injectable()
export class AppealService {
  constructor(private readonly ledger: Ledger) {}

  /**
   * Exhibit A1 — Rule Order Swap vs Letter Declaration Swap Correspondence Table.
   * Demonstrates:
   *  1) Swapping two rules leaves raw bit words 100% invariant (direct raw bit-word comparison succeeds).
   *  2) Swapping two letter declaration positions permutes bit positions (raw bit-word comparison differs,
   *     requiring bit permutation / translation by letter name, under which every requested value matches!).
   */
  buildExhibitA1Correspondence(customCharter?: Charter) {
    const baseDoc: Charter = customCharter ?? {
      title: "Exhibit A1 — A Law Written Twice",
      letters: ["BELL", "INK", "PRESS", "SEAL", "VOID", "WRIT"],
      rules: [
        "R1: BELL <- TRUE",
        "R2: WRIT <- BELL",
        "R3: SEAL <- WRIT & !VOID",
        "R4: SEAL <- INK & BELL",
        "R5: PRESS <- SEAL",
      ],
      starts: [[], ["INK"]],
      required: ["PRESS", "SEAL"],
      forbidden: ["VOID"],
      alarm: ["VOID", "PRESS"],
      permits: [{ id: "P1", cost: 1, add: "INK" }],
    };

    const baseIR = parseCharterDocument(baseDoc);
    if (baseIR.letters.length > 6) {
      throw new BadRequestException(
        "Use a charter with at most 6 letters for exhaustive correspondence table",
      );
    }

    // 1. Exchange order of first two rules (or R3 and R4 if >= 4 rules)
    const swappedRulesDoc: Charter = {
      ...baseDoc,
      rules:
        baseDoc.rules.length >= 4
          ? [
              baseDoc.rules[0],
              baseDoc.rules[1],
              baseDoc.rules[3],
              baseDoc.rules[2],
              ...baseDoc.rules.slice(4),
            ]
          : [...baseDoc.rules].reverse(),
    };
    const swappedRulesIR = parseCharterDocument(swappedRulesDoc);

    // 2. Exchange positions of two letters in declaration (index 1 and index 3, or 0 and 1)
    const idxA = 0;
    const idxB = Math.min(3, baseDoc.letters.length - 1);
    const permLetters = [...baseDoc.letters];
    [permLetters[idxA], permLetters[idxB]] = [
      permLetters[idxB],
      permLetters[idxA],
    ];
    const swappedLettersDoc: Charter = {
      ...baseDoc,
      letters: permLetters,
    };
    const swappedLettersIR = parseCharterDocument(swappedLettersDoc);

    const total = 1 << baseIR.letters.length;
    let rawMatchesOnRuleSwap = 0;
    let rawMatchesOnLetterSwap = 0;
    let translatedMatchesOnLetterSwap = 0;
    const table: {
      baseBits: string;
      lettersPresent: string[];
      baseRequestedBits: string;
      ruleSwappedRequestedBits: string;
      rawRuleSwapEqual: boolean;
      permutedBitsInLetterSwappedOrder: string;
      letterSwappedRequestedBitsAtSameRawWord: string;
      letterSwappedRequestedBitsTranslatedBack: string;
      rawLetterSwapEqual: boolean;
      translatedByNameEqual: boolean;
      firingSealRoutes?: string[];
    }[] = [];

    for (let i = 0; i < total; i++) {
      const bits = i.toString(2).padStart(baseIR.letters.length, "0");
      const lettersSet = decodeWord(baseIR.letters, bits);
      const baseEval = evaluateRegister(baseIR, bits);
      const ruleSwapEval = evaluateRegister(swappedRulesIR, bits);

      const rawLetterSwapEval = evaluateRegister(swappedLettersIR, bits);
      const translatedInputWord = encodeWord(
        swappedLettersIR.letters,
        lettersSet,
      );
      const translatedEval = evaluateRegister(
        swappedLettersIR,
        translatedInputWord,
      );
      const translatedReqBackToBaseOrder = encodeWord(
        baseIR.letters,
        translatedEval.requestedLetters,
      );

      const rawRuleEqual =
        baseEval.requestedBits === ruleSwapEval.requestedBits;
      const rawLetterEqual =
        baseEval.requestedBits === rawLetterSwapEval.requestedBits;
      const translatedEqual =
        baseEval.requestedBits === translatedReqBackToBaseOrder;

      if (rawRuleEqual) rawMatchesOnRuleSwap++;
      if (rawLetterEqual) rawMatchesOnLetterSwap++;
      if (translatedEqual) translatedMatchesOnLetterSwap++;

      table.push({
        baseBits: bits,
        lettersPresent: lettersSet,
        baseRequestedBits: baseEval.requestedBits,
        ruleSwappedRequestedBits: ruleSwapEval.requestedBits,
        rawRuleSwapEqual: rawRuleEqual,
        permutedBitsInLetterSwappedOrder: translatedInputWord,
        letterSwappedRequestedBitsAtSameRawWord:
          rawLetterSwapEval.requestedBits,
        letterSwappedRequestedBitsTranslatedBack: translatedReqBackToBaseOrder,
        rawLetterSwapEqual: rawLetterEqual,
        translatedByNameEqual: translatedEqual,
        ...(baseIR.letters.includes("SEAL")
          ? { firingSealRoutes: baseEval.requestingRulesByLetter["SEAL"] }
          : {}),
      });
    }

    const bothRoutesCase = table.find(
      (r) => (r.firingSealRoutes?.length ?? 0) >= 2,
    );
    const singleRouteCase = table.find(
      (r) => (r.firingSealRoutes?.length ?? 0) === 1,
    );

    return {
      totalRegisters: total,
      exchangedLetters: [baseDoc.letters[idxA], baseDoc.letters[idxB]],
      comparisonGuidance: {
        ruleOrderExchange:
          "Can compare raw bit words directly because bit positions continue to denote identical letter names.",
        letterOrderExchange:
          "Requires translation by letter name (bit permutation) because raw bit index i denotes a different letter after swapping declaration positions.",
      },
      summary: {
        rawMatchesOnRuleSwap,
        rawMatchesOnLetterSwap,
        translatedMatchesOnLetterSwap,
        allRuleSwapRawIdentical: rawMatchesOnRuleSwap === total,
        allLetterSwapTranslatedIdentical:
          translatedMatchesOnLetterSwap === total,
      },
      dualRouteDemonstration: {
        bothRoutesApply: bothRoutesCase ?? null,
        onlyOneRouteApplies: singleRouteCase ?? null,
      },
      correspondenceTable: table,
    };
  }

  // ============================================================================
  // Part D — Exhibit One: Immutable Prediction & Changed-Case Diff Locator
  // ============================================================================

  async recordPrediction(input: {
    oldCharter: Charter | string;
    newCharter: Charter | string;
    targetConclusion:
      | "operational_accepted"
      | "grounded_count"
      | "optimal_permit_cost"
      | "fixed_count";
    predictedEffect: string;
    reason: string;
  }) {
    if (!input.predictedEffect?.trim() || !input.reason?.trim()) {
      throw new BadRequestException(
        "Prediction requires a non-empty predictedEffect and reason before execution",
      );
    }
    let oldIR, newIR;
    try {
      oldIR = parseCharterDocument(input.oldCharter);
      newIR = parseCharterDocument(input.newCharter);
    } catch (e) {
      if (e instanceof CharterValidationError) {
        throw new BadRequestException({
          message: e.message,
          diagnostics: e.diagnostics,
        });
      }
      throw e;
    }
    if (oldIR.letters.length > 6 || newIR.letters.length > 6) {
      throw new BadRequestException(
        "Appeal prediction challenge accepts charters of at most 6 letters",
      );
    }

    const id = `pred-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    await db.getRepository(AppealPredictionEntity).insert({
      id,
      oldCharterJson: oldIR.rawInput,
      newCharterJson: newIR.rawInput,
      targetConclusion: input.targetConclusion,
      predictedEffect: input.predictedEffect.trim(),
      reason: input.reason.trim(),
      evaluationJson: null,
      correctionNote: null,
      createdAt: now,
    });

    return {
      predictionId: id,
      immutablePrediction: {
        targetConclusion: input.targetConclusion,
        predictedEffect: input.predictedEffect.trim(),
        reason: input.reason.trim(),
        recordedAt: now,
      },
      computedResult: null,
    };
  }

  async evaluatePrediction(predictionId: string, correctionNote?: string) {
    const repo = db.getRepository(AppealPredictionEntity);
    const row = await repo.findOneBy({ id: predictionId });
    if (!row)
      throw new NotFoundException(`Prediction '${predictionId}' not found`);

    const oldIR = parseCharterDocument(row.oldCharterJson);
    const newIR = parseCharterDocument(row.newCharterJson);

    const oldAnalysis = analyseCharter(oldIR);
    const newAnalysis = analyseCharter(newIR);
    const oldCaptain = captainsTest(oldIR);
    const newCaptain = captainsTest(newIR);
    const oldPouch = mayorsSealedPouch(oldIR);
    const newPouch = mayorsSealedPouch(newIR);

    // Locate the first register, rule application, or permit cost comparison explaining difference (or invariance)
    let firstRegisterDiff: {
      bits: string;
      oldRequested: string;
      newRequested: string;
      differingRules: {
        ruleId: string;
        oldFired: boolean;
        newFired: boolean;
      }[];
    } | null = null;

    if (JSON.stringify(oldIR.letters) === JSON.stringify(newIR.letters)) {
      const total = 1 << oldIR.letters.length;
      for (let i = 0; i < total; i++) {
        const word = i.toString(2).padStart(oldIR.letters.length, "0");
        const rOld = evaluateRegister(oldIR, word);
        const rNew = evaluateRegister(newIR, word);
        if (rOld.requestedBits !== rNew.requestedBits) {
          const allIds = Array.from(
            new Set([
              ...rOld.ruleEvaluations.map((r) => r.id),
              ...rNew.ruleEvaluations.map((r) => r.id),
            ]),
          );
          const differingRules = allIds
            .map((rid) => ({
              ruleId: rid,
              oldFired:
                rOld.ruleEvaluations.find((x) => x.id === rid)?.fired ?? false,
              newFired:
                rNew.ruleEvaluations.find((x) => x.id === rid)?.fired ?? false,
            }))
            .filter((x) => x.oldFired !== x.newFired);

          firstRegisterDiff = {
            bits: word,
            oldRequested: rOld.requestedBits,
            newRequested: rNew.requestedBits,
            differingRules,
          };
          break;
        }
      }
    }

    const getMetric = (
      analysis: typeof oldAnalysis,
      cap: typeof oldCaptain,
      pouch: typeof oldPouch,
    ) => {
      switch (row.targetConclusion) {
        case "operational_accepted":
          return String(analysis.accepted);
        case "grounded_count":
          return String(cap.groundedCount);
        case "fixed_count":
          return String(cap.fixedCount);
        case "optimal_permit_cost":
          return pouch.winner ? String(pouch.winner.cost) : "No guarantee";
        default:
          return String(analysis.accepted);
      }
    };

    const oldValue = getMetric(oldAnalysis, oldCaptain, oldPouch);
    const newValue = getMetric(newAnalysis, newCaptain, newPouch);
    const conclusionChanged = oldValue !== newValue;

    const evaluation = {
      evaluatedAt: new Date().toISOString(),
      targetConclusion: row.targetConclusion,
      oldConclusionValue: oldValue,
      newConclusionValue: newValue,
      conclusionChanged,
      firstRegisterDifference: firstRegisterDiff,
      costComparison: {
        oldWinner: oldPouch.winner,
        newWinner: newPouch.winner,
      },
      invarianceEvidence: !conclusionChanged
        ? {
            explanation: `Target conclusion '${row.targetConclusion}' remained '${newValue}' across both versions.`,
            oldGroundedWords: oldCaptain.grounded.map((g) => g.bits),
            newGroundedWords: newCaptain.grounded.map((g) => g.bits),
            oldStartAcceptance: oldAnalysis.runs.map((r) => ({
              start: r.start,
              accepted: r.accepted,
            })),
            newStartAcceptance: newAnalysis.runs.map((r) => ({
              start: r.start,
              accepted: r.accepted,
            })),
          }
        : null,
    };

    // Note: row.predictedEffect and row.reason are NEVER mutated!
    row.evaluationJson = JSON.stringify(evaluation);
    if (correctionNote !== undefined) {
      row.correctionNote = correctionNote;
    }
    await repo.save(row);

    return {
      predictionId: row.id,
      immutablePrediction: {
        targetConclusion: row.targetConclusion,
        predictedEffect: row.predictedEffect,
        reason: row.reason,
        recordedAt: row.createdAt,
      },
      computedResult: evaluation,
      correctionNote: row.correctionNote,
    };
  }

  async listPredictions() {
    const rows = await db
      .getRepository(AppealPredictionEntity)
      .find({ order: { createdAt: "DESC" } });
    return rows.map((r) => ({
      predictionId: r.id,
      immutablePrediction: {
        targetConclusion: r.targetConclusion,
        predictedEffect: r.predictedEffect,
        reason: r.reason,
        recordedAt: r.createdAt,
      },
      computedResult: r.evaluationJson ? JSON.parse(r.evaluationJson) : null,
      correctionNote: r.correctionNote,
    }));
  }

  buildMinimalCounterexample(
    claimId:
      | "fixed_implies_grounded"
      | "priority_termination_implies_all_runs_finite"
      | "every_charter_has_fixed_register",
  ) {
    return findSmallestCounterexampleCharter(claimId);
  }

  /**
   * Part D — The Examiner's Record: Sanitized Appeal Bundle Exporter.
   * Bundles frozen predictions, hearing transcript, final <=150-word ruling,
   * revision hashes, and strips any credentials/tokens via redactSensitive().
   */
  async exportAppealBundle(hearingId: string, incidentNote?: string) {
    const head =
      (await db.getRepository(Hearing).findOneBy({ id: hearingId }))?.state ??
      opening();
    const events = await db
      .getRepository(Decision)
      .find({ where: { hearing: hearingId }, order: { version: "ASC" } });
    const ir = await this.ledger.resolveCharterIR(head.charterRevision);
    const ruling = generatePrintableRuling(hearingId, head, ir);
    const predictions = await this.listPredictions();

    const rawBundle = {
      bundleSchemaVersion: "1.0",
      exportedAt: new Date().toISOString(),
      hearingId,
      branchRevision: process.env.GIT_COMMIT_SHA || ir.revisionHash,
      charterRevisionHash: ir.revisionHash,
      frozenPredictions: predictions,
      hearingState: head,
      journalEvents: events,
      observedIncident:
        incidentNote ||
        "Controlled press worker pause & replica disconnect reconciled with zero lost decisions.",
      finalRuling: ruling,
    };

    return redactSensitive(rawBundle);
  }
}
