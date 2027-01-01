-- Complete PostgreSQL 17 Schema for Postmark Tribunal (New Installation)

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
  actor varchar(32) NOT NULL CHECK (actor IN ('clerk', 'inspector', 'judge')),
  "refreshTokenHash" varchar(128) NOT NULL,
  generation integer NOT NULL DEFAULT 1,
  revoked boolean NOT NULL DEFAULT false,
  "expiresAt" varchar(64) NOT NULL,
  "createdAt" varchar(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS hearing (
  id varchar(40) PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{1,40}$'),
  state text NOT NULL
);

CREATE TABLE IF NOT EXISTS decision (
  seq serial PRIMARY KEY,
  hearing varchar(40) NOT NULL REFERENCES hearing(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version >= 1),
  actor varchar(32) NOT NULL,
  key varchar(80) NOT NULL,
  command text NOT NULL,
  snapshot text NOT NULL,
  "at" varchar(64) NOT NULL,
  "traceId" varchar(64),
  UNIQUE (hearing, version),
  UNIQUE (hearing, key)
);

CREATE INDEX IF NOT EXISTS idx_decision_hearing_version_seq
  ON decision (hearing, version DESC);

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

CREATE TABLE IF NOT EXISTS margin_note (
  uid varchar(128) PRIMARY KEY,
  hearing varchar(40) NOT NULL,
  actor varchar(32) NOT NULL,
  payload text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_margin_note_hearing ON margin_note (hearing);

CREATE TABLE IF NOT EXISTS dispatch (
  uid varchar(64) PRIMARY KEY,
  hearing varchar(40) NOT NULL REFERENCES hearing(id) ON DELETE RESTRICT,
  version integer NOT NULL,
  sent boolean NOT NULL DEFAULT false,
  "traceId" varchar(64),
  "streamEntryId" varchar(64),
  UNIQUE (hearing, version)
);

CREATE INDEX IF NOT EXISTS idx_dispatch_unsent ON dispatch (sent, version) WHERE sent = false;

CREATE TABLE IF NOT EXISTS bulletin (
  uid varchar(64) PRIMARY KEY,
  hearing varchar(40) NOT NULL REFERENCES hearing(id) ON DELETE RESTRICT,
  version integer NOT NULL,
  summary text NOT NULL,
  UNIQUE (hearing, version)
);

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
