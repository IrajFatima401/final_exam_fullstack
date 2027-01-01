import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { MarginNote, Note, Dispatch, Bulletin, mergeOrSet } from "./mail";
import {
  AppealPredictionEntity,
  CharterRejectedEditEntity,
  CharterRevisionEntity,
  CommandReceiptEntity,
  FencingAuditEntity,
  PermitJobEntity,
  QuarantineMessageEntity,
  SessionEntity,
} from "./entities";
import {
  Command,
  State,
  decide,
  opening,
  validateAndCanonicalizeCommand,
  view,
} from "./hearing";
import {
  Charter,
  CharterIR,
  CharterValidationError,
  exportCanonicalCharter,
  parseCharterDocument,
} from "./interpreter";
import { getActiveCharterIR, setActiveCharter } from "./logic";
import { defaultBroker } from "./broker";
import {
  cacheReadsTotal,
  decisionsTotal,
  INSTANCE_ID,
  recordSpan,
  retriesTotal,
  txLockWaitSeconds,
} from "./telemetry";

@Entity()
export class Hearing {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
}

@Entity()
@Index(["hearing", "version"], { unique: true })
@Index(["hearing", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() hearing!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column() at!: string;
  @Column("varchar", { nullable: true }) traceId?: string | null;
}

const url = process.env.DATABASE_URL;
export const ALL_ENTITIES = [
  Hearing,
  Decision,
  MarginNote,
  Dispatch,
  Bulletin,
  CharterRevisionEntity,
  CharterRejectedEditEntity,
  SessionEntity,
  CommandReceiptEntity,
  QuarantineMessageEntity,
  PermitJobEntity,
  FencingAuditEntity,
  AppealPredictionEntity,
];

const common = {
  entities: ALL_ENTITIES,
  synchronize: !url || process.env.DB_SYNC === "true",
};

export const db = new DataSource(
  url
    ? { type: "postgres", url, ...common }
    : process.env.DB_MEMORY_ONLY === "true"
      ? {
          type: "sqljs",
          autoSave: false,
          ...common,
        }
      : {
          type: "sqljs",
          location: process.env.DB_FILE || "postmark.sqlite",
          autoSave: true,
          ...common,
        },
);

let txQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs a serialized transaction locally on SQL.js or a native ACID transaction on PostgreSQL
 * with bounded lock_timeout and transient lock retry policy.
 */
export async function runSerializedTransaction<T>(
  fn: (manager: DataSource["manager"]) => Promise<T>,
  maxRetries = 2,
): Promise<T> {
  const executeWithRetry = async (): Promise<T> => {
    let attempt = 0;
    for (;;) {
      try {
        return await db.transaction(async (manager) => {
          if (url) {
            await manager.query("SET LOCAL lock_timeout = '3000ms'");
          }
          return fn(manager);
        });
      } catch (err) {
        attempt++;
        const msg = String((err as Error)?.message ?? err);
        const isTransientLock =
          msg.includes("lock timeout") ||
          msg.includes("deadlock") ||
          msg.includes("could not serialize");
        if (isTransientLock && attempt <= maxRetries) {
          await new Promise((r) => setTimeout(r, 25 * attempt));
          continue;
        }
        throw err;
      }
    }
  };

  if (url) {
    return executeWithRetry();
  }
  const next = txQueue.then(executeWithRetry);
  txQueue = next.then(
    () => {},
    () => {},
  );
  return next;
}

const revisionCache = new Map<string, CharterIR>();

export async function seedInitialCharterRevision(): Promise<void> {
  const ir = getActiveCharterIR();
  revisionCache.set(ir.revisionHash, ir);
  const repo = db.getRepository(CharterRevisionEntity);
  const existing = await repo.findOneBy({ revId: ir.revisionHash });
  if (!existing) {
    await repo
      .update({ isCurrent: true }, { isCurrent: false })
      .catch(() => {});
    await repo.save({
      revId: ir.revisionHash,
      title: ir.title,
      rawInput: ir.rawInput,
      canonicalJson: JSON.stringify(exportCanonicalCharter(ir)),
      isCurrent: true,
      createdAt: new Date().toISOString(),
    });
  }
}

export async function init(): Promise<void> {
  if (!db.isInitialized) {
    await db.initialize();
  }
  await defaultBroker.connect();
  await seedInitialCharterRevision();
}

@Injectable()
export class Ledger {
  async resolveCharterIR(revisionHash?: string): Promise<CharterIR> {
    if (!revisionHash) return getActiveCharterIR();
    if (revisionCache.has(revisionHash))
      return revisionCache.get(revisionHash)!;
    const row = await db
      .getRepository(CharterRevisionEntity)
      .findOneBy({ revId: revisionHash });
    if (!row) return getActiveCharterIR();
    const parsed = parseCharterDocument(row.rawInput);
    revisionCache.set(revisionHash, parsed);
    return parsed;
  }

  async listCharterRevisions() {
    const revisions = await db
      .getRepository(CharterRevisionEntity)
      .find({ order: { createdAt: "DESC" } });
    const rejected = await db
      .getRepository(CharterRejectedEditEntity)
      .find({ order: { id: "DESC" }, take: 10 });
    return { revisions, rejected };
  }

  async importCharter(rawInput: string | Charter) {
    const rawStr =
      typeof rawInput === "string"
        ? rawInput
        : JSON.stringify(rawInput, null, 2);
    const currentValid = getActiveCharterIR();
    try {
      const nextIR = setActiveCharter(rawStr);
      revisionCache.set(nextIR.revisionHash, nextIR);
      const canonical = exportCanonicalCharter(nextIR);
      await runSerializedTransaction(async (manager) => {
        const repo = manager.getRepository(CharterRevisionEntity);
        await repo.update({ isCurrent: true }, { isCurrent: false });
        await repo.save({
          revId: nextIR.revisionHash,
          title: nextIR.title,
          rawInput: rawStr,
          canonicalJson: JSON.stringify(canonical),
          isCurrent: true,
          createdAt: new Date().toISOString(),
        });
      });
      return {
        accepted: true,
        revisionHash: nextIR.revisionHash,
        charter: canonical,
        rawInput: rawStr,
      };
    } catch (e) {
      if (e instanceof CharterValidationError) {
        await db.getRepository(CharterRejectedEditEntity).insert({
          rawInput: rawStr,
          normalisedForm: null,
          diagnosticsJson: JSON.stringify(e.diagnostics),
          lastValidRevId: currentValid.revisionHash,
          createdAt: new Date().toISOString(),
        });
        throw new BadRequestException({
          message: e.message,
          diagnostics: e.diagnostics,
          lastAcceptedRevision: currentValid.revisionHash,
        });
      }
      throw e;
    }
  }

  async events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { hearing: id }, order: { version: "ASC" } });
  }

  async read(id: string, cut?: number) {
    if (cut === undefined) {
      const liveKey = `hearing:${id}:live`;
      const cached = await defaultBroker.getCache(liveKey);
      if (cached) {
        cacheReadsTotal.inc({
          scope: "live",
          result: "hit",
          replica: INSTANCE_ID,
        });
        return JSON.parse(cached);
      }
      cacheReadsTotal.inc({
        scope: "live",
        result: "miss",
        replica: INSTANCE_ID,
      });
      const state =
        (await db.getRepository(Hearing).findOneBy({ id }))?.state ?? opening();
      const ir = await this.resolveCharterIR(state.charterRevision);
      const data = view(state, ir);
      await defaultBroker.setCache(liveKey, JSON.stringify(data), 20);
      return data;
    }

    // Historical versioned read
    const headState =
      (await db.getRepository(Hearing).findOneBy({ id }))?.state ?? opening();
    if (!Number.isInteger(cut) || cut < 0 || cut > headState.version) {
      throw new BadRequestException("Unknown version");
    }
    if (cut > 0) {
      const histKey = `hearing:${id}:v:${cut}`;
      const cachedHist = await defaultBroker.getCache(histKey);
      if (cachedHist) {
        cacheReadsTotal.inc({
          scope: "historical",
          result: "hit",
          replica: INSTANCE_ID,
        });
        return JSON.parse(cachedHist);
      }
      cacheReadsTotal.inc({
        scope: "historical",
        result: "miss",
        replica: INSTANCE_ID,
      });
      const row = await db
        .getRepository(Decision)
        .findOneBy({ hearing: id, version: cut });
      const snap = row?.snapshot ?? opening();
      const ir = await this.resolveCharterIR(snap.charterRevision);
      const data = view(snap, ir);
      await defaultBroker.setCache(histKey, JSON.stringify(data), 120);
      return data;
    }

    const ir = await this.resolveCharterIR(headState.charterRevision);
    return view(opening(), ir);
  }

  async apply(id: string, c: Command, actor: string, traceId = "") {
    // Validate action-specific payload before opening transaction so rejected requests leave DB untouched
    const canonicalPayload = validateAndCanonicalizeCommand(c);
    const txStart = Date.now();
    let wasIdempotentRetry = false;

    const result = await runSerializedTransaction(async (manager) => {
      const lockStart = performance.now();
      if (url) {
        // Documented lock acquisition order:
        // 1. Transaction-scoped advisory lock on hearing ID (covers version 0 before head row exists!)
        // 2. Pessimistic write row lock (FOR UPDATE) on hearing head row
        await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [id]);
      }
      const repo = manager.getRepository(Hearing);
      let hearing = await repo.findOne({
        where: { id },
        ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
      });
      txLockWaitSeconds.observe(
        { replica: INSTANCE_ID },
        (performance.now() - lockStart) / 1000,
      );

      if (!hearing) hearing = repo.create({ id, state: opening() });

      // Check command receipt for idempotency or key collision
      const receiptRepo = manager.getRepository(CommandReceiptEntity);
      const receiptUid = `${id}:${c.key}`;
      const existingReceipt = await receiptRepo.findOneBy({ uid: receiptUid });
      if (existingReceipt) {
        if (
          existingReceipt.actor !== actor ||
          existingReceipt.canonicalPayload !== canonicalPayload
        ) {
          throw new ConflictException(
            `Client key '${c.key}' is already occupied by a different command, actor, or observed version`,
          );
        }
        wasIdempotentRetry = true;
        return JSON.parse(existingReceipt.responseJson);
      }

      // Legacy fallback check on Decision table if migrated from pre-receipt data
      const journal = manager.getRepository(Decision);
      const prevDecision = await journal.findOneBy({ hearing: id, key: c.key });
      if (prevDecision) {
        const prevCanonical = validateAndCanonicalizeCommand(
          prevDecision.command,
        );
        if (
          prevDecision.actor !== actor ||
          prevCanonical !== canonicalPayload
        ) {
          throw new ConflictException("Key taken");
        }
        wasIdempotentRetry = true;
        const prevIr = await this.resolveCharterIR(
          prevDecision.snapshot.charterRevision,
        );
        return view(prevDecision.snapshot, prevIr);
      }

      const targetIR =
        c.action === "open"
          ? getActiveCharterIR()
          : await this.resolveCharterIR(hearing.state.charterRevision);

      hearing.state = decide(hearing.state, c, actor, targetIR);
      const responseView = view(hearing.state, targetIR);
      const nowIso = new Date().toISOString();

      await repo.save(hearing);
      await journal.insert({
        hearing: id,
        version: hearing.state.version,
        key: c.key,
        actor,
        command: c,
        snapshot: hearing.state,
        at: nowIso,
        traceId: traceId || null,
      });
      await receiptRepo.insert({
        uid: receiptUid,
        hearing: id,
        clientKey: c.key,
        actor,
        canonicalPayload,
        decisionVersion: hearing.state.version,
        responseJson: JSON.stringify(responseView),
        traceId: traceId || undefined,
        createdAt: nowIso,
      });
      await manager.insert(Dispatch, {
        uid: `${id}:${hearing.state.version}`,
        hearing: id,
        version: hearing.state.version,
        sent: false,
        traceId: traceId || null,
        streamEntryId: null,
      });

      return responseView;
    });

    if (wasIdempotentRetry) {
      retriesTotal.inc({ action: c.action, replica: INSTANCE_ID });
      if (traceId) {
        recordSpan({
          traceId,
          name: "hearing.decision.idempotent_retry",
          startMs: txStart,
          attributes: {
            hearing: id,
            action: c.action,
            clientKey: c.key,
            idempotentReplay: true,
          },
        });
      }
      return result;
    }

    decisionsTotal.inc({ action: c.action, replica: INSTANCE_ID });
    await defaultBroker.delCache(`hearing:${id}:live`);
    if (traceId) {
      recordSpan({
        traceId,
        name: "hearing.decision.commit",
        startMs: txStart,
        attributes: {
          hearing: id,
          version: result.version,
          action: c.action,
          outboxUid: `${id}:${result.version}`,
        },
      });
    }
    return result;
  }

  async readNotes(id: string) {
    const rows = await db
      .getRepository(MarginNote)
      .find({ where: { hearing: id }, order: { uid: "ASC" } });
    const merged = mergeOrSet(rows, id);
    return {
      rows,
      visible: merged.visible,
      hiddenLabels: merged.hiddenLabels,
      addRecords: merged.addRecords,
      removedTagsByLabel: merged.removedTagsByLabel,
    };
  }

  async writeNote(id: string, note: Note, actor: string) {
    const trimmedText = note.text.trim();
    if (!trimmedText || trimmedText.length > 90) {
      throw new BadRequestException(
        "Annotation text must be 1 to 90 characters after trimming",
      );
    }
    if (
      note.op === "remove" &&
      (!Array.isArray(note.seen) || note.seen.length === 0)
    ) {
      throw new BadRequestException(
        "Remove operation must specify observed add tags in 'seen'",
      );
    }
    const head =
      (await db.getRepository(Hearing).findOneBy({ id }))?.state ?? opening();
    if (note.version > head.version) {
      throw new BadRequestException(
        `Cannot annotate future version ${note.version} (current hearing version is ${head.version})`,
      );
    }

    const cleanNote: Note = {
      tag: note.tag,
      ...(note.opId ? { opId: note.opId } : {}),
      version: note.version,
      text: trimmedText,
      op: note.op,
      seen: [...note.seen],
    };

    const opIdentity = cleanNote.opId ?? cleanNote.tag;
    const uid = `${id}:${opIdentity}`;

    await runSerializedTransaction(async (manager) => {
      const repo = manager.getRepository(MarginNote);
      const prev = await repo.findOneBy({ uid });
      if (prev) {
        const canonicalPrev = JSON.stringify({
          tag: prev.payload.tag,
          version: prev.payload.version,
          text: prev.payload.text.trim(),
          op: prev.payload.op,
          seen: [...(prev.payload.seen ?? [])].sort(),
        });
        const canonicalNext = JSON.stringify({
          tag: cleanNote.tag,
          version: cleanNote.version,
          text: cleanNote.text,
          op: cleanNote.op,
          seen: [...cleanNote.seen].sort(),
        });
        if (prev.actor !== actor || canonicalPrev !== canonicalNext) {
          throw new ConflictException(
            "Operation identity already used for a different payload or actor",
          );
        }
        return;
      }
      await repo.insert({ uid, actor, hearing: id, payload: cleanNote });
    });

    return this.readNotes(id);
  }
}
