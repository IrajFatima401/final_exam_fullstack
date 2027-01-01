#!/usr/bin/env node
"use strict";
/**
 * Exhibit C1 — Backup, Empty-Database Restore, and Independent Journal Replay Verifier.
 * Exports durable charter revisions, hearing heads, and committed decisions from a source DB,
 * restores them into a fresh empty database, replays every hearing from opening charter +
 * accepted commands alone, and locates the earliest divergence if any saved word disagrees.
 */

const fs = require("node:fs");
const initSqlJs = require("sql.js");
const { parseCharterDocument } = require("../dist/interpreter");
const { opening, decide } = require("../dist/hearing");

function verifyReplayFromRows(charterRawByRev, hearings, decisions) {
  const results = [];

  for (const h of hearings) {
    const savedHead =
      typeof h.state === "string" ? JSON.parse(h.state) : h.state;
    const hEvents = decisions
      .filter((d) => d.hearing === h.id)
      .sort((a, b) => a.version - b.version);

    let replayed = opening();
    let earliestDivergence = null;
    const irRaw =
      charterRawByRev.get(savedHead.charterRevision) ||
      fs.readFileSync(process.env.CHARTER_FILE || "data/quay.json", "utf8");
    const ir = parseCharterDocument(irRaw);

    for (const ev of hEvents) {
      const cmd =
        typeof ev.command === "string" ? JSON.parse(ev.command) : ev.command;
      const savedSnap =
        typeof ev.snapshot === "string" ? JSON.parse(ev.snapshot) : ev.snapshot;

      replayed = decide(replayed, cmd, ev.actor, ir);

      const replayedWord = replayed.trace.at(-1) || "";
      const savedWord = (savedSnap.trace || []).at(-1) || "";

      if (
        !earliestDivergence &&
        (replayedWord !== savedWord || replayed.version !== savedSnap.version)
      ) {
        earliestDivergence = {
          version: ev.version,
          replayedWord,
          savedWord,
          reason: `Replayed register '${replayedWord}' diverged from saved snapshot '${savedWord}' at decision v${ev.version}`,
        };
      }
    }

    if (
      !earliestDivergence &&
      JSON.stringify(replayed.trace) !== JSON.stringify(savedHead.trace)
    ) {
      const diffIdx = Math.max(replayed.trace.length, savedHead.trace.length);
      for (let i = 0; i < diffIdx; i++) {
        if (replayed.trace[i] !== savedHead.trace[i]) {
          earliestDivergence = {
            traceIndex: i,
            replayedWord: replayed.trace[i] || null,
            savedWord: savedHead.trace[i] || null,
            reason: `Head trace diverged at delivery index ${i}`,
          };
          break;
        }
      }
    }

    results.push({
      hearing: h.id,
      decisionsReplayed: hEvents.length,
      matchesSavedRecord: earliestDivergence === null,
      earliestDivergence,
    });
  }

  return results;
}

async function backupAndRestoreSqlite(sourceDbPath, restoreDbPath) {
  const SQL = await initSqlJs();
  const srcBytes = fs.readFileSync(sourceDbPath);
  const srcDb = new SQL.Database(srcBytes);

  const queryRows = (dbInst, sql) => {
    const res = dbInst.exec(sql);
    if (!res.length) return [];
    const cols = res[0].columns;
    return res[0].values.map((vals) =>
      Object.fromEntries(cols.map((c, idx) => [c, vals[idx]])),
    );
  };

  const revisions = queryRows(srcDb, "SELECT * FROM charter_revision");
  const hearings = queryRows(srcDb, "SELECT * FROM hearing");
  const decisions = queryRows(
    srcDb,
    "SELECT * FROM decision ORDER BY version ASC",
  );

  // Restore into brand-new empty SQLite database
  const destDb = new SQL.Database();
  destDb.run(`
    CREATE TABLE charter_revision (revId TEXT PRIMARY KEY, title TEXT, rawInput TEXT, canonicalJson TEXT, isCurrent INTEGER, createdAt TEXT);
    CREATE TABLE hearing (id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE decision (seq INTEGER PRIMARY KEY AUTOINCREMENT, hearing TEXT NOT NULL, version INTEGER NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL, command TEXT NOT NULL, snapshot TEXT NOT NULL, at TEXT NOT NULL, traceId TEXT);
  `);

  for (const r of revisions) {
    destDb.run("INSERT INTO charter_revision VALUES (?, ?, ?, ?, ?, ?)", [
      r.revId,
      r.title,
      r.rawInput,
      r.canonicalJson,
      r.isCurrent,
      r.createdAt,
    ]);
  }
  for (const h of hearings) {
    destDb.run("INSERT INTO hearing VALUES (?, ?)", [h.id, h.state]);
  }
  for (const d of decisions) {
    destDb.run(
      "INSERT INTO decision (hearing, version, actor, key, command, snapshot, at, traceId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [
        d.hearing,
        d.version,
        d.actor,
        d.key,
        d.command,
        d.snapshot,
        d.at,
        d.traceId ?? null,
      ],
    );
  }

  if (restoreDbPath) {
    fs.writeFileSync(restoreDbPath, Buffer.from(destDb.export()));
  }

  const restoredRevs = queryRows(destDb, "SELECT * FROM charter_revision");
  const restoredHearings = queryRows(destDb, "SELECT * FROM hearing");
  const restoredDecisions = queryRows(
    destDb,
    "SELECT * FROM decision ORDER BY version ASC",
  );

  const revMap = new Map(restoredRevs.map((r) => [r.revId, r.rawInput]));
  const report = verifyReplayFromRows(
    revMap,
    restoredHearings,
    restoredDecisions,
  );

  srcDb.close();
  destDb.close();
  return report;
}

if (require.main === module) {
  const src = process.argv[2] || "postmark.sqlite";
  const dst = process.argv[3] || "exports/restored-verify.sqlite";
  fs.mkdirSync("exports", { recursive: true });
  backupAndRestoreSqlite(src, dst)
    .then((rep) => {
      console.log(
        JSON.stringify(
          { source: src, restoredTo: dst, hearings: rep },
          null,
          2,
        ),
      );
      if (rep.some((r) => !r.matchesSavedRecord)) process.exitCode = 1;
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}

module.exports = { verifyReplayFromRows, backupAndRestoreSqlite };
