# Personal Engineering Record, Architecture & Release Evidence — POSTMARK

**Repository:** `https://github.com/IrajFatima401/final_exam_fullstack.git`  
**Student Roll Number:** `241900`  
**Baseline Commit Preserved:** Initial commit (`chore: initial Postmark starter baseline`) retains the untouched starter repository including `.github`.

---

## 1. Agile Board & Traceability Matrix

| Board ID | Story / Outcome | Acceptance Criteria | Branch / Commit Scope | Automated Verification |
|---|---|---|---|---|
| **PM-101** | Charter Parser, IR & Canonical Exporter | 2–12 letters (`TRUE` reserved), ≤24 rules, 1-based rule/col diagnostics, Tarjan SCCs, lossless round-trip | `feat/part-a-interpreter` -> `main` | `tests/comprehensive.test.cjs` (Cases 1–12) |
| **PM-102** | Captain's Test, Printer's Petition & Independent Reader | GL reduct derivation rounds, min-cardinality ASCII-tiebreak supports, smallest unfounded set $U$, zero-import checker process | `feat/part-a-interpreter` -> `main` | `tests/comprehensive.test.cjs` (Cases 13–20) + `scripts/independent-checker.cjs` |
| **PM-103** | Sorting Machine & Mayor's Sealed Pouch | Reverse-topological termination ranks, shortest breach/terminal/cycle witnesses, optimal permits under single-permit loss + competitor bounds | `feat/part-a-synthesis` -> `main` | `tests/comprehensive.test.cjs` (Cases 21–27) |
| **PM-201** | Routed React/Redux Three-Desk Console | `/desk`, `/editor`, `/laboratory`, `/margins`, `/split-docket`, `/journal`, `/appeal`; 390px & 1366px responsive; keyboard graph + table; ≤150-word ruling | `feat/part-b-hearing-ui` -> `main` | Browser Journeys 1–3 in `tests/comprehensive.test.cjs` |
| **PM-202** | Disconnected Desks OR-Set & SSE Stream | Observed-Remove Set `(hearing, version, trimmedText)`, IndexedDB + Service Worker offline reload, 3-replica 50+ op convergence, SSE gap backfill | `feat/part-b-crdt-sse` -> `main` | `tests/comprehensive.test.cjs` (Cases 28–34) |
| **PM-301** | Transactional Ledger, Shared Sessions & Locks | PostgreSQL `pg_advisory_xact_lock` + `FOR UPDATE`, `CommandReceipt` canonical idempotency, token rotation & cross-replica logout, migrations `001` & `002` | `feat/part-c-postal-service` -> `main` | `tests/comprehensive.test.cjs` (Cases 35–42) |
| **PM-302** | Transactional Outbox, Press Recovery & Fenced Jobs | Relay -> Redis Streams (`press-1`, `press-2`), `XAUTOCLAIM`, quarantine + redrive, contiguous prefix, `PermitJob` lease + `fencingToken` | `feat/part-c-printing-press` -> `main` | `tests/comprehensive.test.cjs` (Cases 43–48) |
| **PM-401** | Blackout Observability, Benchmark & Live Appeal | 1,200-req 24-client benchmark, 10,200-row query plan, OTel trace propagation, Exhibit C3 rollback, Part D immutable prediction & appeal bundle | `feat/part-d-appeal` -> `main` | `scripts/benchmark.cjs` + `tests/comprehensive.test.cjs` (Cases 49–52) |

---

## 2. Definition of Done (DoD) & Self-Review Checklist

1. **Zero Placeholders:** No `TODO`, mock stubs in production paths, or truncated modules.
2. **Type & Format Cleanliness:** `tsc --noEmit` passes under `"strict": true`; Vite bundle compiles cleanly including Web Worker.
3. **Backward Compatibility:** All supplied examiner scripts (`rehearsal.cjs`, `field.cjs`, `ferry.cjs`, `load.cjs`, `replay.cjs`, `ruling.cjs`) and all 10 starter tests in `tests/office.test.cjs` continue to pass unmodified alongside 42+ new automated suites (52+ total automated cases).
4. **Security & Redaction:** Sensitive fields (`password`, `token`, `refreshToken`, `Authorization`) are redacted from structured logs, OpenTelemetry span attributes, IndexedDB snapshots, and exported JSON bundles.
5. **Reproducibility:** Both compulsory hearings (`quay + morning` and `mirror + evening`), Exhibits A1/A2/B1/B2/C1/C2/C3, and Part D predictions reproduce deterministically via single commands.

---

## 3. Architectural Decision Records (ADRs)

### ADR-001: Isomorphic Pure Interpreter Shared Across Server, CLI, Browser Preview, and Web Worker
- **Context:** Part A requires identical Charter evaluation in the CLI, server API, and browser preview, while Part B requires non-blocking state-graph computation in a Web Worker with request cancellation.
- **Decision:** Implement `src/interpreter.ts` with zero Node-specific (`node:fs`, `node:crypto`) or NestJS imports, including an embedded deterministic SHA-256 implementation for revision hashing.
- **Alternatives Considered:**
  1. *Server-only interpreter via HTTP RPC*: Rejected because offline desks and instant keystroke diagnostics in `/editor` cannot function during network partitions.
  2. *Duplicating parser logic in JS for frontend and TS for backend*: Rejected due to semantic drift risk between browser preview and server evaluation.
- **Reconsideration Criteria:** If charter alphabet bounds grew from `≤ 12` letters ($2^{12} = 4,096$ states) to `≥ 24` letters ($16.7\text{M}$ states), compile the core bitset engine to WebAssembly (Wasm) shared by Node and the browser Web Worker.

### ADR-002: Two-Tier Locking (`pg_advisory_xact_lock` + `FOR UPDATE`) with Atomic `CommandReceipt` & `Dispatch` Outbox
- **Context:** At `version = 0`, no row yet exists in `hearing` for an unopened hearing ID, so `SELECT ... FOR UPDATE` alone cannot serialize two concurrent `open` requests racing across `east` and `west` API replicas (Exhibit C1). Furthermore, dropped connections after commit require exact original response replay even after subsequent versions advance the hearing.
- **Decision:** Acquire `pg_advisory_xact_lock(hashtext(hearing_id))` under `SET LOCAL lock_timeout = '3000ms'` first, then lock `hearing` (`FOR UPDATE`), verify `command_receipt` (`UNIQUE(hearing, clientKey)`) using canonical command equality (including observed `version`), and commit `(Hearing, Decision, CommandReceipt, Dispatch)` in one ACID transaction.
- **Alternatives Considered:**
  1. *`SERIALIZABLE` isolation without advisory locks*: Higher abort/retry churn under contended writes and differing serialization error codes across drivers.
  2. *Redis distributed locks (Redlock)*: Unsafe for transactional correctness because lock lease expiry during GC pause violates single-winner version contiguity without DB-enforced constraints.
- **Reconsideration Criteria:** If hash collisions on 32-bit `hashtext(id)` caused false lock contention at >10,000 concurrent active hearings, switch to 64-bit two-argument `pg_advisory_xact_lock(h1, h2)` derived from SHA-256 of `hearing_id`.

### ADR-003: Observed-Remove Set (OR-Set) Without Wall-Clock Timestamps + Monotonic `fencingToken` for Long Permit Jobs
- **Context:** Ferry desks operate offline with skewed device clocks; concurrent `remove` and `add` of the same annotation text must preserve the un-observed `add`, and out-of-order `remove`-before-`add` delivery must still converge. Separately, paused background workers resuming a long permit search must never overwrite progress committed by a replacement lease holder.
- **Decision:** Represent annotations as `(AddRecords, RemovedTags)` merged by pure set union (`ActiveTags = AddedTags \ RemovedTags` scoped to `(hearing, version, trimmedText)`). For `PermitJob`, increment integer `fencingToken` on every lease acquisition and guard progress writes with `WHERE job_id = $1 AND fencing_token = $2 AND status = 'running'`.
- **Alternatives Considered:**
  1. *Last-Write-Wins (LWW) using client timestamps*: Explicitly forbidden by postal rules and loses concurrent unobserved additions when clocks skew.
  2. *Worker heartbeat checks without DB fencing tokens*: Vulnerable to TOCTOU races when a worker pauses after checking its lease and writes stale progress moments later.
- **Reconsideration Criteria:** If annotation history per hearing exceeded 100,000 tombstones, add causal version-vector garbage collection once all registered replicas acknowledge a checkpoint epoch.

---

## 4. Processing Diagram & Failure Timelines (Part C — The Unprinted Edition & Exhibit C3)

### Asynchronous Outbox -> Stream -> Bulletin Pipeline
```mermaid
sequenceDiagram
    participant Clerk
    participant API as API Replica (East/West)
    participant PG as PostgreSQL (ACID)
    participant Relay as Outbox Relay
    participant Stream as Redis Stream (postmark:dispatch)
    participant Worker as Press Worker (press-1 / press-2)

    Clerk->>API: POST /api/hearing/:id (key, version, action)
    API->>PG: BEGIN; advisory_lock(id); INSERT decision, command_receipt, dispatch(sent=false); COMMIT
    API-->>Clerk: 201 Receipt (X-Trace-Id)
    Relay->>PG: SELECT * FROM dispatch WHERE sent = false
    Relay->>Stream: XADD postmark:dispatch * uid=id:ver traceId=...
    Relay->>PG: UPDATE dispatch SET sent = true
    Worker->>Stream: XREADGROUP GROUP press consumer COUNT 12
    Worker->>PG: INSERT INTO bulletin(uid, hearing, version, summary) [UNIQUE(hearing, version)]
    Worker->>Stream: XACK postmark:dispatch press entryId
```

### Failure Timeline 1: Relay Interrupted After `XADD` Before Recording `sent = true`
1. `t0`: Decision `v2` commits `dispatch(uid="harbour:2", sent=false)`.
2. `t1`: Relay executes `XADD` -> stream entry `179879-1` created; Relay crashes before `UPDATE dispatch SET sent=true`.
3. `t2`: Relay restarts, re-reads `sent=false`, executes `XADD` -> second stream entry `179879-2` for `"harbour:2"`, marks `sent=true`.
4. `t3`: `press-1` processes `179879-1`, commits `Bulletin("harbour:2")` (`accepted_write`), and `XACK`s `179879-1`.
5. `t4`: `press-2` receives duplicate transport delivery `179879-2`, detects existing `Bulletin("harbour:2")` via PK/UNIQUE constraint, records `refused_write` in `fencing_audit`, and `XACK`s `179879-2`. Public contiguous prefix remains exact (`v1..v2`) with zero duplicate side effects.

### Failure Timeline 2: Worker Stopped After Committing `Bulletin` Before `XACK`
1. `t0`: `press-1` reads stream entry `179880-1` (`uid="harbour:3"`), commits `Bulletin("harbour:3")` to PostgreSQL, and terminates before calling `XACK`.
2. `t1`: Entry `179880-1` remains in Redis Pending Entries List (PEL) owned by `press-1`.
3. `t2`: After `PRESS_CLAIM_IDLE_MS`, `press-2` claims `179880-1` via `XAUTOCLAIM`, sees `Bulletin("harbour:3")` already committed, logs idempotent `refused_write`, and executes `XACK` (`acknowledged`).
4. **If All Redis Data Disappears:** Calling `POST /api/hearing/:id/reconcile` (`{"rebuildMissing": true}`) or `node scripts/reconcile.cjs <id> --rebuild` reconstructs every missing `Bulletin` deterministically from PostgreSQL `Decision` snapshots and pinned `CharterRevision` records alone.

### Exhibit C2: Why Three Durable Identities Answer Different Questions
- **Stream Entry Number (`179879-2`)**: Identifies a *transport delivery attempt* in Redis Streams (needed for `XACK` and PEL recovery; multiple stream entries can carry the same logical dispatch after relay retry).
- **Hearing Decision Version (`harbour:2`)**: Identifies the *immutable logical legal decision* and enforces exactly-once logical `Bulletin` storage (`UNIQUE(hearing, version)`).
- **Lease Generation / Fencing Token (`job-abc:gen-2`)**: Establishes *temporal write authority* among competing workers on mutable job progress so an older paused worker (`gen-1`) is rejected by the database once `gen-2` takes over.

### Exhibit C3: Release Decision & Reviewer Audit Command
- **Business-Level Rehearsal Signal:** `ops/release.sh` deploys candidate `$IMAGE`, verifies `/health` (process alive), runs `scripts/field.cjs`, and runs `scripts/reconcile.cjs <id> --require-complete`. If a broken candidate breaks worker bulletin publication, `/health` returns `200 OK` (green health check) while `reconcile.cjs --require-complete` exits non-zero (`oldestUnresolvedGap = 1`), halting promotion and automatically restoring `$previous` without touching any published hearing rows!
- **Exact Reviewer Command to Identify Which Revision Answered a Request During Transition:**
  ```bash
  curl -i -sS http://127.0.0.1:8080/health | grep -E "X-Request-Id|X-Node|version|charterRevision"
  ```
  Every HTTP response emits `X-Request-Id`, `X-Node` (`east` or `west`), and `X-Trace-Id`, correlated in structured JSON logs and `/api/telemetry/traces` with `RELEASE_VERSION` / image digest in `$RELEASE_DIR/release_history.jsonl`.

---

## 5. AI Assistance & Independent Verification Log

- **Significant AI Assistance Used:** Assisted in scaffolding TypeScript boilerplate for NestJS DTO validation, Tarjan SCC traversal, React Split-Docket responsive views, and OpenAPI schema generation.
- **Independently Tested Suggestion & Engineering Decision Made:**
  - *Initial Suggestion Tested:* Use BFS distance comparison (`distance.get(to) < distance.get(from)`) as found in the starter `src/logic.ts` to detect cycles in the Sorting Machine reachable graph.
  - *Independent Verification Test:* Constructed a bipartite hypercube diamond graph where branch 1 queues state `X` at BFS depth 2, and branch 2 transitions from depth 2 back through an ancestor cycle where `distance(to) >= distance(from)`, proving BFS level comparison is unsound for general directed cycle detection and cannot extract shortest `prefix + cycle` witnesses.
  - *Engineering Decision:* Replaced BFS cycle heuristic with exact reverse-topological Kahn elimination (`remainingOut[u] > 0` after terminal propagation), which simultaneously proves DAG termination, computes exact `rank[w] = 1 + max successor rank`, and isolates cycle-reachable vertices for exact shortest-cycle BFS witness extraction. Verified via randomized small-case property testing against an independent DFS 3-color cycle detector in `tests/comprehensive.test.cjs`.
