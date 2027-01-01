-- Migration 002: Zero-Downtime Upgrade for Existing Installation Containing Published Hearings
-- Preserves all committed hearing heads, decision journal transcripts, margin notes, and bulletins without mutation.

BEGIN;

ALTER TABLE decision ADD COLUMN IF NOT EXISTS "traceId" varchar(64);
ALTER TABLE dispatch ADD COLUMN IF NOT EXISTS "traceId" varchar(64);
ALTER TABLE dispatch ADD COLUMN IF NOT EXISTS "streamEntryId" varchar(64);

CREATE INDEX IF NOT EXISTS idx_decision_hearing_version_seq
  ON decision (hearing, version DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bulletin_hearing_version
  ON bulletin (hearing, version);

CREATE TABLE IF NOT EXISTS charter_revision (
  "revId" varchar(64) PRIMARY KEY,
  title varchar(255) NOT NULL,
  "rawInput" text NOT NULL,
  "canonicalJson" text NOT NULL,
  "isCurrent" boolean NOT NULL DEFAULT false,
  "createdAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS charter_rejected_edit (
  id serial PRIMARY KEY,
  "rawInput" text NOT NULL,
  "normalisedForm" text,
  "diagnosticsJson" text NOT NULL,
  "lastValidRevId" varchar(64) NOT NULL,
  "createdAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS session_record (
  "sessionId" varchar(64) PRIMARY KEY,
  actor varchar(32) NOT NULL,
  "refreshTokenHash" varchar(128) NOT NULL,
  generation integer NOT NULL DEFAULT 1,
  revoked boolean NOT NULL DEFAULT false,
  "expiresAt" varchar(64) NOT NULL,
  "createdAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS command_receipt (
  uid varchar(128) PRIMARY KEY,
  hearing varchar(40) NOT NULL REFERENCES hearing(id) ON DELETE RESTRICT,
  "clientKey" varchar(80) NOT NULL,
  actor varchar(32) NOT NULL,
  "canonicalPayload" text NOT NULL,
  "decisionVersion" integer NOT NULL,
  "responseJson" text NOT NULL,
  "traceId" varchar(64),
  "createdAt" varchar(64) NOT NULL,
  UNIQUE (hearing, "clientKey")
);

-- Backfill command receipts for already-committed decisions (including Published hearings)
INSERT INTO command_receipt (
  uid, hearing, "clientKey", actor, "canonicalPayload", "decisionVersion", "responseJson", "createdAt"
)
SELECT
  d.hearing || ':' || d.key,
  d.hearing,
  d.key,
  d.actor,
  d.command,
  d.version,
  d.snapshot,
  d."at"
FROM decision d
ON CONFLICT (uid) DO NOTHING;

CREATE TABLE IF NOT EXISTS quarantine_message (
  id serial PRIMARY KEY,
  "streamEntryId" varchar(64) NOT NULL,
  uid varchar(64),
  "rawPayload" text NOT NULL,
  attempts integer NOT NULL,
  reason text NOT NULL,
  redriven boolean NOT NULL DEFAULT false,
  "createdAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS permit_job (
  "jobId" varchar(64) PRIMARY KEY,
  "charterRevision" varchar(64) NOT NULL,
  "charterSnapshotJson" text NOT NULL,
  "optionsJson" text NOT NULL,
  "totalSubsets" integer NOT NULL,
  "cursorMask" integer NOT NULL DEFAULT 0,
  status varchar(32) NOT NULL,
  "leaseHolder" varchar(128),
  "leaseExpiresAt" varchar(64),
  "fencingToken" integer NOT NULL DEFAULT 0,
  "partialBestJson" text,
  "finalResultJson" text,
  "failureReason" text,
  "traceId" varchar(64),
  "createdAt" varchar(64) NOT NULL,
  "updatedAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS fencing_audit (
  id serial PRIMARY KEY,
  "targetType" varchar(32) NOT NULL,
  "targetId" varchar(128) NOT NULL,
  "workerId" varchar(128) NOT NULL,
  "durableIdentity" varchar(128) NOT NULL,
  "streamEntryId" varchar(64),
  "leaseGeneration" integer NOT NULL DEFAULT 0,
  outcome varchar(32) NOT NULL,
  reason text NOT NULL,
  "createdAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS appeal_prediction (
  id varchar(64) PRIMARY KEY,
  "oldCharterJson" text NOT NULL,
  "newCharterJson" text NOT NULL,
  "targetConclusion" varchar(64) NOT NULL,
  "predictedEffect" text NOT NULL,
  reason text NOT NULL,
  "evaluationJson" text,
  "correctionNote" text,
  "createdAt" varchar(64) NOT NULL
);

COMMIT;
