import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  db,
  Decision,
  Hearing,
  Ledger,
  runSerializedTransaction,
} from "./store";
import { Bulletin, Dispatch } from "./mail";
import {
  FencingAuditEntity,
  PermitJobEntity,
  QuarantineMessageEntity,
} from "./entities";
import { defaultBroker, StreamEntry } from "./broker";
import {
  CharterIR,
  compileEffectiveRules,
  evaluateRegister,
  exploreStart,
  parseCharterDocument,
} from "./interpreter";
import { getActiveCharterIR } from "./logic";
import { opening, decide } from "./hearing";
import {
  INSTANCE_ID,
  oldestPendingAgeSeconds,
  publicationLagSeconds,
  quarantinedJobsTotal,
  recordSpan,
  streamBacklogGauge,
} from "./telemetry";

export const DISPATCH_STREAM = "postmark:dispatch";
export const PRESS_GROUP = "press";
export const DEFAULT_CLAIM_IDLE_MS = Number(
  process.env.PRESS_CLAIM_IDLE_MS || 4000,
);
export const MAX_DELIVERY_RETRIES = Number(process.env.PRESS_MAX_RETRIES || 3);
export const JOB_LEASE_DURATION_MS = Number(process.env.JOB_LEASE_MS || 5000);

@Injectable()
export class PressService {
  constructor(private readonly ledger: Ledger) {}

  /**
   * Relay step: publishes pending transactional outbox rows (sent = false) to Redis Streams.
   * Separated from worker consumption so relay interruptions can be tested independently
   * (The Unprinted Edition: interrupt after xAdd before marking sent = true).
   */
  async relayOutboxBatch(options?: {
    limit?: number;
    simulateCrashBeforeMarkSent?: boolean;
  }) {
    await defaultBroker.ensureConsumerGroup(DISPATCH_STREAM, PRESS_GROUP);
    const pending = await db.getRepository(Dispatch).find({
      where: { sent: false },
      take: options?.limit ?? 40,
      order: { version: "ASC" },
    });

    const published: { uid: string; streamEntryId: string }[] = [];
    for (const row of pending) {
      const startMs = Date.now();
      const entryId = await defaultBroker.xAdd(DISPATCH_STREAM, {
        uid: row.uid,
        traceId: row.traceId ?? "",
      });
      published.push({ uid: row.uid, streamEntryId: entryId });

      if (row.traceId) {
        recordSpan({
          traceId: row.traceId,
          name: "outbox.relay.publish",
          service: "postmark-relay",
          startMs,
          attributes: { uid: row.uid, streamEntryId: entryId },
        });
      }

      if (options?.simulateCrashBeforeMarkSent) {
        // Simulates relay crash right after publishing to stream before updating sent=true
        break;
      }

      await db
        .getRepository(Dispatch)
        .update(row.uid, { sent: true, streamEntryId: entryId });
    }

    await this.refreshStreamGauges();
    return published;
  }

  /**
   * Processes a single stream entry idempotently.
   * Enforces durable logical uniqueness via Bulletin primary/unique key (uid = hearing:version).
   * Acknowledgements happen STRICTLY AFTER the database transaction commits the Bulletin.
   */
  async processStreamEntry(
    entry: StreamEntry,
    consumerName = INSTANCE_ID,
    options?: {
      simulateCrashBeforeAck?: boolean;
      retryLimit?: number;
    },
  ): Promise<{
    outcome: "created" | "duplicate_ignored" | "quarantined";
    uid?: string;
    streamEntryId: string;
  }> {
    const startMs = Date.now();
    const maxRetries = options?.retryLimit ?? MAX_DELIVERY_RETRIES;
    const uid = entry.message?.uid;
    const traceId = entry.message?.traceId || "";

    try {
      if (!uid || !/^[a-z0-9-]{1,40}:[0-9]+$/.test(uid)) {
        throw new Error(`Malformed dispatch uid '${String(uid)}'`);
      }
      const [hearingId, verStr] = uid.split(":");
      const version = Number(verStr);

      const event = await db
        .getRepository(Decision)
        .findOneBy({ hearing: hearingId, version });
      if (!event) {
        throw new Error(`Missing source Decision row for ${uid}`);
      }

      const pinnedIR = await this.ledger.resolveCharterIR(
        event.snapshot.charterRevision,
      );
      const activeRules = compileEffectiveRules(
        pinnedIR,
        event.snapshot.permits ?? [],
      );
      const rep = evaluateRegister(
        pinnedIR,
        event.snapshot.letters,
        activeRules,
      );

      const bulletinSummary = {
        hearing: hearingId,
        version,
        charterRevision:
          event.snapshot.charterRevision ?? pinnedIR.revisionHash,
        bits: rep.bits,
        letters: rep.letters,
        enabled: rep.enabled,
        alarm: rep.alarm,
        grounded: rep.grounded,
        originEvidence: {
          layers: rep.proof.layers,
          firstRoundByLetter: rep.proof.firstRoundByLetter,
          justifyingRulesByLetter: rep.proof.justifyingRulesByLetter,
          unexplained: rep.proof.unexplained,
        },
        decisionAt: event.at,
        publishedAt: new Date().toISOString(),
        traceId: traceId || event.traceId || null,
      };

      let createdNew = false;
      await runSerializedTransaction(async (manager) => {
        const bRepo = manager.getRepository(Bulletin);
        const existing = await bRepo.findOneBy({ uid });
        if (existing) {
          createdNew = false;
          await manager.getRepository(FencingAuditEntity).insert({
            targetType: "bulletin",
            targetId: uid,
            workerId: consumerName,
            durableIdentity: uid,
            streamEntryId: entry.id,
            leaseGeneration: 0,
            outcome: "refused_write",
            reason: `Bulletin '${uid}' already exists (idempotent duplicate transport delivery suppressed by UNIQUE(hearing, version) / PK uid)`,
            createdAt: new Date().toISOString(),
          });
          return;
        }

        await bRepo.insert({
          uid,
          hearing: hearingId,
          version,
          summary: bulletinSummary,
        });
        createdNew = true;
        await manager.getRepository(FencingAuditEntity).insert({
          targetType: "bulletin",
          targetId: uid,
          workerId: consumerName,
          durableIdentity: uid,
          streamEntryId: entry.id,
          leaseGeneration: 0,
          outcome: "accepted_write",
          reason: `Durable bulletin committed for decision version ${version}`,
          createdAt: new Date().toISOString(),
        });
      });

      if (createdNew && event.at) {
        const lagSec = Math.max(
          0,
          (Date.now() - new Date(event.at).getTime()) / 1000,
        );
        publicationLagSeconds.observe(lagSec);
      }

      if (traceId || event.traceId) {
        recordSpan({
          traceId: (traceId || event.traceId)!,
          name: createdNew ? "press.bulletin.commit" : "press.bulletin.dedup",
          service: "postmark-worker",
          startMs,
          attributes: {
            uid,
            consumer: consumerName,
            streamEntryId: entry.id,
            createdNew,
          },
        });
      }

      if (options?.simulateCrashBeforeAck) {
        return {
          outcome: createdNew ? "created" : "duplicate_ignored",
          uid,
          streamEntryId: entry.id,
        };
      }

      await defaultBroker.xAck(DISPATCH_STREAM, PRESS_GROUP, entry.id);
      await db.getRepository(FencingAuditEntity).insert({
        targetType: "bulletin",
        targetId: uid,
        workerId: consumerName,
        durableIdentity: uid,
        streamEntryId: entry.id,
        leaseGeneration: 0,
        outcome: "acknowledged",
        reason: "Stream entry acknowledged after durable bulletin verification",
        createdAt: new Date().toISOString(),
      });

      return {
        outcome: createdNew ? "created" : "duplicate_ignored",
        uid,
        streamEntryId: entry.id,
      };
    } catch (err) {
      const reason = (err as Error).message || String(err);
      const isMalformed = reason.includes("Malformed dispatch");
      if (isMalformed || entry.deliveryCount >= maxRetries) {
        await db.getRepository(QuarantineMessageEntity).insert({
          streamEntryId: entry.id,
          uid: uid || "MALFORMED",
          rawPayload: JSON.stringify(entry.message ?? {}),
          attempts: entry.deliveryCount,
          reason,
          redriven: false,
          createdAt: new Date().toISOString(),
        });
        quarantinedJobsTotal.inc();
        // Acknowledge quarantined message so poison message never blocks subsequent valid deliveries
        await defaultBroker.xAck(DISPATCH_STREAM, PRESS_GROUP, entry.id);
        return { outcome: "quarantined", uid, streamEntryId: entry.id };
      }
      // Leave unacknowledged in PEL so XAUTOCLAIM retries after claim interval
      throw err;
    }
  }

  /**
   * Executes one worker poll cycle: claims stale pending messages from unavailable consumers,
   * then reads fresh consumer-group entries.
   */
  async runWorkerTick(
    consumerName = INSTANCE_ID,
    claimIdleMs = DEFAULT_CLAIM_IDLE_MS,
  ) {
    await defaultBroker.ensureConsumerGroup(DISPATCH_STREAM, PRESS_GROUP);
    const results: Awaited<ReturnType<PressService["processStreamEntry"]>>[] =
      [];

    const claimed = await defaultBroker.xAutoClaim(
      DISPATCH_STREAM,
      PRESS_GROUP,
      consumerName,
      claimIdleMs,
      12,
    );
    for (const item of claimed) {
      try {
        results.push(await this.processStreamEntry(item, consumerName));
      } catch {
        // Remains in PEL until retry limit -> quarantine
      }
    }

    const fresh = await defaultBroker.xReadGroup(
      DISPATCH_STREAM,
      PRESS_GROUP,
      consumerName,
      12,
      50,
    );
    for (const item of fresh) {
      try {
        results.push(await this.processStreamEntry(item, consumerName));
      } catch {
        // Remains in PEL until retry limit -> quarantine
      }
    }

    await this.refreshStreamGauges();
    return results;
  }

  /**
   * Controlled Redrive from Quarantine preserving original dispatch identity (uid).
   */
  async redriveQuarantined(quarantineId: number) {
    const qRepo = db.getRepository(QuarantineMessageEntity);
    const item = await qRepo.findOneBy({ id: quarantineId });
    if (!item) throw new NotFoundException("Quarantined record not found");
    if (!item.uid || item.uid === "MALFORMED") {
      throw new BadRequestException(
        "Cannot redrive message without valid dispatch uid",
      );
    }
    const streamEntryId = await defaultBroker.xAdd(DISPATCH_STREAM, {
      uid: item.uid,
      redriveOf: String(item.id),
    });
    item.redriven = true;
    await qRepo.save(item);
    return { redriven: true, uid: item.uid, streamEntryId };
  }

  /**
   * Public Reading Desk Contiguous Prefix View.
   * Exposes ONLY the longest contiguous prefix beginning at version 1, alongside
   * highestStoredVersion, highestContiguousVersion, oldestUnresolvedGap, and latestCommittedVersion
   * so a judge can distinguish asynchronous processing delay from absence of a decision.
   */
  async readBulletinsEdition(hearingId: string) {
    const allStored = await db
      .getRepository(Bulletin)
      .find({ where: { hearing: hearingId }, order: { version: "ASC" } });
    const head =
      (await db.getRepository(Hearing).findOneBy({ id: hearingId }))?.state ??
      opening();

    const byVersion = new Map(allStored.map((b) => [b.version, b]));
    const prefix: Bulletin[] = [];
    let expected = 1;
    while (byVersion.has(expected)) {
      prefix.push(byVersion.get(expected)!);
      expected++;
    }

    const highestContiguousVersion = prefix.length;
    const highestStoredVersion =
      allStored.length > 0 ? allStored[allStored.length - 1].version : 0;

    let oldestUnresolvedGap: number | null = null;
    if (head.version > highestContiguousVersion) {
      oldestUnresolvedGap = highestContiguousVersion + 1;
    }

    const status =
      head.version === 0
        ? "no_decisions_committed"
        : highestContiguousVersion === head.version
          ? "complete"
          : "processing_delay";

    return {
      hearing: hearingId,
      status,
      latestDecisionVersion: head.version,
      highestStoredVersion,
      highestContiguousVersion,
      oldestUnresolvedGap,
      prefix,
      storedBulletins: allStored,
    };
  }

  /**
   * Rebuilds missing bulletins directly from durable PostgreSQL/SQL.js Decision journal rows
   * (e.g. after total Redis data loss) and reconciles against independent journal replay!
   */
  async reconcileAndRebuildEdition(
    hearingId: string,
    options?: { rebuildMissing?: boolean },
  ) {
    const events = await db
      .getRepository(Decision)
      .find({ where: { hearing: hearingId }, order: { version: "ASC" } });
    let bulletins = await db
      .getRepository(Bulletin)
      .find({ where: { hearing: hearingId }, order: { version: "ASC" } });
    const audits = await db.getRepository(FencingAuditEntity).find({
      where: { targetType: "bulletin" },
      order: { id: "ASC" },
    });

    if (options?.rebuildMissing) {
      const existingVersions = new Set(bulletins.map((b) => b.version));
      for (const ev of events) {
        if (!existingVersions.has(ev.version)) {
          const ir = await this.ledger.resolveCharterIR(
            ev.snapshot.charterRevision,
          );
          const rules = compileEffectiveRules(ir, ev.snapshot.permits ?? []);
          const rep = evaluateRegister(ir, ev.snapshot.letters, rules);
          const uid = `${hearingId}:${ev.version}`;
          await db.getRepository(Bulletin).save({
            uid,
            hearing: hearingId,
            version: ev.version,
            summary: {
              hearing: hearingId,
              version: ev.version,
              charterRevision: ev.snapshot.charterRevision ?? ir.revisionHash,
              bits: rep.bits,
              letters: rep.letters,
              enabled: rep.enabled,
              alarm: rep.alarm,
              grounded: rep.grounded,
              originEvidence: {
                layers: rep.proof.layers,
                firstRoundByLetter: rep.proof.firstRoundByLetter,
                justifyingRulesByLetter: rep.proof.justifyingRulesByLetter,
                unexplained: rep.proof.unexplained,
              },
              rebuiltFromJournal: true,
            },
          });
        }
      }
      bulletins = await db
        .getRepository(Bulletin)
        .find({ where: { hearing: hearingId }, order: { version: "ASC" } });
    }

    // Independent journal replay from opening charter + accepted commands alone
    const bulletinByVer = new Map(bulletins.map((b) => [b.version, b]));
    const skippedVersions: number[] = [];
    const mismatches: {
      version: number;
      expectedBits: string;
      bulletinBits: string;
    }[] = [];

    let replayedState = opening();
    let pinnedIR: CharterIR = getActiveCharterIR();

    for (const ev of events) {
      if (ev.version === 1) {
        pinnedIR = await this.ledger.resolveCharterIR(
          ev.snapshot.charterRevision,
        );
      }
      replayedState = decide(replayedState, ev.command, ev.actor, pinnedIR);
      const rules = compileEffectiveRules(
        pinnedIR,
        replayedState.permits ?? [],
      );
      const expectedRep = evaluateRegister(
        pinnedIR,
        replayedState.letters,
        rules,
      );

      const b = bulletinByVer.get(ev.version);
      if (!b) {
        skippedVersions.push(ev.version);
      } else {
        const bSummary = b.summary as { bits?: string };
        if (bSummary.bits !== expectedRep.bits) {
          mismatches.push({
            version: ev.version,
            expectedBits: expectedRep.bits,
            bulletinBits: String(bSummary.bits),
          });
        }
      }
    }

    const repeatedDeliveries = audits
      .filter(
        (a) =>
          a.targetId.startsWith(`${hearingId}:`) &&
          a.outcome === "refused_write",
      )
      .map((a) => ({
        uid: a.targetId,
        workerId: a.workerId,
        streamEntryId: a.streamEntryId,
        reason: a.reason,
      }));

    return {
      hearing: hearingId,
      decisionsCommitted: events.length,
      bulletinsStored: bulletins.length,
      consistent: skippedVersions.length === 0 && mismatches.length === 0,
      skippedVersions,
      repeatedTransportDeliveries: repeatedDeliveries,
      mismatches,
    };
  }

  // ============================================================================
  // Long Calculations: Resumable Permit Search Jobs with Lease & Fencing Token
  // ============================================================================

  async submitPermitJob(
    options?: {
      immunePermitIds?: string[];
      excludedStartIndices?: number[];
      charterRevision?: string;
    },
    traceId = "",
  ) {
    const ir = await this.ledger.resolveCharterIR(options?.charterRevision);
    const jobId = `job-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const totalSubsets = 1 << ir.permits.length;

    await db.getRepository(PermitJobEntity).insert({
      jobId,
      charterRevision: ir.revisionHash,
      charterSnapshotJson: ir.rawInput,
      optionsJson: JSON.stringify({
        immunePermitIds: options?.immunePermitIds ?? [],
        excludedStartIndices: options?.excludedStartIndices ?? [],
        searchOrder: "mask_ascending_0_to_2^m-1",
      }),
      totalSubsets,
      cursorMask: 0,
      status: "queued",
      leaseHolder: null,
      leaseExpiresAt: null,
      fencingToken: 0,
      partialBestJson: null,
      finalResultJson: null,
      failureReason: null,
      traceId: traceId || null,
      createdAt: now,
      updatedAt: now,
    });

    return {
      jobId,
      status: "queued",
      statusUrl: `/api/jobs/plan/${jobId}`,
      charterRevision: ir.revisionHash,
      totalSubsets,
    };
  }

  async getPermitJobStatus(jobId: string) {
    const job = await db.getRepository(PermitJobEntity).findOneBy({ jobId });
    if (!job) throw new NotFoundException(`Permit job '${jobId}' not found`);
    const partialBest = job.partialBestJson
      ? JSON.parse(job.partialBestJson)
      : null;
    const finalResult = job.finalResultJson
      ? JSON.parse(job.finalResultJson)
      : null;

    const classification =
      job.status === "completed"
        ? finalResult?.winner
          ? "proved_optimum"
          : "proved_impossibility"
        : partialBest
          ? "known_feasible_not_proved_optimum"
          : "searching_unproved";

    return {
      jobId: job.jobId,
      status: job.status,
      classification,
      charterRevision: job.charterRevision,
      progress: {
        evaluatedSubsets: job.cursorMask,
        totalSubsets: job.totalSubsets,
        percent:
          job.totalSubsets > 0
            ? Math.round((job.cursorMask / job.totalSubsets) * 100)
            : 100,
      },
      lease: {
        holder: job.leaseHolder,
        expiresAt: job.leaseExpiresAt,
        fencingToken: job.fencingToken,
      },
      partialBest: partialBest
        ? { ...partialBest, isProvedOptimum: false }
        : null,
      finalResult,
      failureReason: job.failureReason,
      updatedAt: job.updatedAt,
    };
  }

  /**
   * Acquires or steals an expired lease on a queued/running permit job,
   * atomically incrementing fencingToken (1 -> 2 -> 3 ...).
   */
  async acquireJobLease(
    jobId: string,
    workerId = INSTANCE_ID,
    leaseDurationMs = JOB_LEASE_DURATION_MS,
  ): Promise<{ acquired: boolean; fencingToken: number; cursorMask: number }> {
    return runSerializedTransaction(async (manager) => {
      const repo = manager.getRepository(PermitJobEntity);
      const job = await repo.findOne({
        where: { jobId },
        ...(process.env.DATABASE_URL
          ? { lock: { mode: "pessimistic_write" as const } }
          : {}),
      });
      if (!job) throw new NotFoundException(`Job '${jobId}' not found`);
      if (["completed", "cancelled", "failed"].includes(job.status)) {
        return {
          acquired: false,
          fencingToken: job.fencingToken,
          cursorMask: job.cursorMask,
        };
      }
      const now = Date.now();
      const leaseActive =
        job.status === "running" &&
        job.leaseHolder &&
        job.leaseHolder !== workerId &&
        job.leaseExpiresAt &&
        new Date(job.leaseExpiresAt).getTime() > now;

      if (leaseActive) {
        return {
          acquired: false,
          fencingToken: job.fencingToken,
          cursorMask: job.cursorMask,
        };
      }

      job.fencingToken += 1;
      job.leaseHolder = workerId;
      job.leaseExpiresAt = new Date(now + leaseDurationMs).toISOString();
      job.status = "running";
      job.updatedAt = new Date(now).toISOString();
      await repo.save(job);

      return {
        acquired: true,
        fencingToken: job.fencingToken,
        cursorMask: job.cursorMask,
      };
    });
  }

  /**
   * Advances a leased permit job by `chunkSize` masks using a strict fencingToken check.
   * If a replacement worker has already acquired a newer lease generation, the database
   * REJECTS this worker's stale progress write and logs the refusal in FencingAuditEntity!
   */
  async advancePermitJobChunk(
    jobId: string,
    workerId: string,
    fencingToken: number,
    chunkSize = 16,
    leaseDurationMs = JOB_LEASE_DURATION_MS,
  ): Promise<{
    accepted: boolean;
    status: string;
    cursorMask: number;
    reason?: string;
  }> {
    const jobSnapshot = await db
      .getRepository(PermitJobEntity)
      .findOneBy({ jobId });
    if (!jobSnapshot) throw new NotFoundException(`Job '${jobId}' not found`);

    const ir = parseCharterDocument(jobSnapshot.charterSnapshotJson);
    const opts = JSON.parse(jobSnapshot.optionsJson) as {
      immunePermitIds?: string[];
      excludedStartIndices?: number[];
    };
    const immuneSet = new Set([
      ...(opts.immunePermitIds ?? []),
      ...ir.permits.filter((p) => p.immune).map((p) => p.id),
    ]);
    const excludedStarts = new Set(opts.excludedStartIndices ?? []);
    const activeStarts = ir.starts.filter((_, i) => !excludedStarts.has(i));

    const startMask = jobSnapshot.cursorMask;
    const endMask = Math.min(jobSnapshot.totalSubsets, startMask + chunkSize);

    let bestCandidate: {
      ids: string[];
      cost: number;
      greatestRunLength: number;
      permitCount: number;
    } | null = jobSnapshot.partialBestJson
      ? JSON.parse(jobSnapshot.partialBestJson)
      : null;

    const isBetter = (
      a: NonNullable<typeof bestCandidate>,
      b: NonNullable<typeof bestCandidate>,
    ) => {
      if (a.cost !== b.cost) return a.cost < b.cost;
      if (a.greatestRunLength !== b.greatestRunLength)
        return a.greatestRunLength < b.greatestRunLength;
      if (a.permitCount !== b.permitCount) return a.permitCount < b.permitCount;
      return JSON.stringify(a.ids) < JSON.stringify(b.ids);
    };

    for (let mask = startMask; mask < endMask; mask++) {
      const chosen = ir.permits.filter((_, i) => (mask & (1 << i)) !== 0);
      const ids = chosen.map((p) => p.id).sort();
      const cost = chosen.reduce((s, p) => s + p.cost, 0);

      const trials = [ids];
      for (const p of chosen) {
        if (!immuneSet.has(p.id)) {
          trials.push(ids.filter((x) => x !== p.id));
        }
      }

      let ok = true;
      let maxRun = 0;
      for (const batch of trials) {
        const rules = compileEffectiveRules(ir, batch);
        for (const s of activeStarts) {
          const exp = exploreStart(ir, s, rules);
          if (!exp.accepted) {
            ok = false;
            break;
          }
          maxRun = Math.max(maxRun, exp.longestRun?.length ?? 0);
        }
        if (!ok) break;
      }

      if (ok) {
        const cand = {
          ids,
          cost,
          greatestRunLength: maxRun,
          permitCount: ids.length,
        };
        if (!bestCandidate || isBetter(cand, bestCandidate)) {
          bestCandidate = cand;
        }
      }
    }

    // Fenced database commit: ONLY accepted if fencingToken still matches AND status === 'running'!
    return runSerializedTransaction(async (manager) => {
      const repo = manager.getRepository(PermitJobEntity);
      const current = await repo.findOne({
        where: { jobId },
        ...(process.env.DATABASE_URL
          ? { lock: { mode: "pessimistic_write" as const } }
          : {}),
      });
      if (!current) throw new NotFoundException(`Job '${jobId}' not found`);

      if (current.status === "cancelled") {
        await manager.getRepository(FencingAuditEntity).insert({
          targetType: "permit_job",
          targetId: jobId,
          workerId,
          durableIdentity: `${jobId}:gen-${fencingToken}`,
          streamEntryId: "",
          leaseGeneration: fencingToken,
          outcome: "refused_write",
          reason: `Job '${jobId}' was already cancelled before chunk [${startMask}..${endMask}] committed`,
          createdAt: new Date().toISOString(),
        });
        return {
          accepted: false,
          status: current.status,
          cursorMask: current.cursorMask,
          reason: "Job cancelled",
        };
      }

      if (
        current.fencingToken !== fencingToken ||
        current.leaseHolder !== workerId ||
        current.status !== "running"
      ) {
        await manager.getRepository(FencingAuditEntity).insert({
          targetType: "permit_job",
          targetId: jobId,
          workerId,
          durableIdentity: `${jobId}:gen-${fencingToken}`,
          streamEntryId: "",
          leaseGeneration: fencingToken,
          outcome: "refused_write",
          reason: `Stale fencing token ${fencingToken} from '${workerId}' rejected; current lease generation is ${current.fencingToken} held by '${String(current.leaseHolder)}'`,
          createdAt: new Date().toISOString(),
        });
        return {
          accepted: false,
          status: current.status,
          cursorMask: current.cursorMask,
          reason: `Fencing token mismatch (presented ${fencingToken}, current ${current.fencingToken})`,
        };
      }

      current.cursorMask = endMask;
      current.partialBestJson = bestCandidate
        ? JSON.stringify({ ...bestCandidate, isProvedOptimum: false })
        : null;
      current.leaseExpiresAt = new Date(
        Date.now() + leaseDurationMs,
      ).toISOString();
      current.updatedAt = new Date().toISOString();

      if (endMask >= current.totalSubsets) {
        current.status = "completed";
        current.finalResultJson = JSON.stringify({
          status: bestCandidate ? "optimal" : "No guarantee",
          winner: bestCandidate,
          isProvedOptimum: Boolean(bestCandidate),
          isProvedImpossibility: !bestCandidate,
          totalSubsetsEvaluated: current.totalSubsets,
        });
      }

      await repo.save(current);
      await manager.getRepository(FencingAuditEntity).insert({
        targetType: "permit_job",
        targetId: jobId,
        workerId,
        durableIdentity: `${jobId}:gen-${fencingToken}`,
        streamEntryId: "",
        leaseGeneration: fencingToken,
        outcome: "accepted_write",
        reason: `Progress advanced [${startMask}..${endMask}] under fencing token ${fencingToken}`,
        createdAt: new Date().toISOString(),
      });

      return {
        accepted: true,
        status: current.status,
        cursorMask: current.cursorMask,
      };
    });
  }

  /**
   * Cancels an active or queued permit job.
   * Deterministic race outcome: if the job already committed 'completed', returns 409 Conflict
   * preserving the completed optimum; if cancellation commits first, any in-flight worker chunk
   * is fenced off and partial progress remains tagged 'known_feasible_not_proved_optimum'.
   */
  async cancelPermitJob(jobId: string) {
    return runSerializedTransaction(async (manager) => {
      const repo = manager.getRepository(PermitJobEntity);
      const job = await repo.findOne({
        where: { jobId },
        ...(process.env.DATABASE_URL
          ? { lock: { mode: "pessimistic_write" as const } }
          : {}),
      });
      if (!job) throw new NotFoundException(`Permit job '${jobId}' not found`);
      if (job.status === "completed") {
        throw new ConflictException(
          "Cancellation lost race to completion: job has already committed a final proved result",
        );
      }
      if (job.status !== "cancelled") {
        job.status = "cancelled";
        job.fencingToken += 1; // Bump fencing token to immediately fence any in-flight worker!
        job.leaseHolder = null;
        job.updatedAt = new Date().toISOString();
        await repo.save(job);
      }
      return this.getPermitJobStatus(jobId);
    });
  }

  async processPendingPermitJobsTick(workerId = INSTANCE_ID) {
    const candidates = await db.getRepository(PermitJobEntity).find({
      where: [{ status: "queued" }, { status: "running" }],
      order: { createdAt: "ASC" },
      take: 4,
    });
    for (const c of candidates) {
      const lease = await this.acquireJobLease(c.jobId, workerId);
      if (lease.acquired) {
        await this.advancePermitJobChunk(
          c.jobId,
          workerId,
          lease.fencingToken,
          64,
        );
      }
    }
  }

  async listFencingAudit() {
    return db.getRepository(FencingAuditEntity).find({ order: { id: "ASC" } });
  }

  async listQuarantine() {
    return db
      .getRepository(QuarantineMessageEntity)
      .find({ order: { id: "ASC" } });
  }

  private async refreshStreamGauges() {
    const st = await defaultBroker.getStreamStats(DISPATCH_STREAM, PRESS_GROUP);
    const unsentCount = await db
      .getRepository(Dispatch)
      .count({ where: { sent: false } });
    streamBacklogGauge.set(st.pendingCount + st.unreadCount + unsentCount);
    oldestPendingAgeSeconds.set(st.oldestPendingAgeMs / 1000);
  }
}
