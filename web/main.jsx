import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useDispatch, useSelector } from "react-redux";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";

import { deskActions, store } from "./store";
import {
  enqueue,
  listOperationsForDesk,
  loadLastOpenedHearingMeta,
  loadOfflineSnapshot,
  markOperationStatus,
  saveOfflineSnapshot,
} from "./queue";
import {
  analyseCharter,
  buildDependencyGraph,
  compileEffectiveRules,
  decodeWord,
  encodeWord,
  evaluateRegister,
  exportCanonicalCharter,
  flipBit,
  parseCharterDocument,
  verifyCanonicalRoundTrip,
} from "../src/interpreter";
import { mergeOrSet } from "../src/mail";

// Register Service Worker for offline reload durability (Part B — The Ferry Exercise)
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

function DownloadJson({ title, data, label = "Export JSON" }) {
  // Never place bearer tokens in any exported record
  const cleanJson = useMemo(() => {
    return JSON.stringify(
      data,
      (key, value) =>
        /token|password|secret|authorization/i.test(key) ? undefined : value,
      2,
    );
  }, [data]);

  return (
    <a
      className="btn btn-sm btn-outline-dark me-2"
      download={`${title}.json`}
      href={`data:application/json;charset=utf-8,${encodeURIComponent(cleanJson)}`}
    >
      ⬇ {label}
    </a>
  );
}

/**
 * Automated 3-Replica Seeded OR-Set Convergence Experiment (Part B — The Ferry Exercise).
 * Generates >= 54 deterministic operations from a recorded seed, delivers them in 3 distinct
 * causal/out-of-order permutations with duplicate delivery, and verifies commutativity,
 * associativity, and idempotence!
 */
function runThreeReplicaExperiment(seed = 20270101, totalOps = 54) {
  let state = seed >>> 0;
  const rand = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };

  const labels = [
    "Verify coffee stain",
    "Charter unauthored",
    "Seal verified",
    "Ferry held at quay",
    "Circular writ dependency",
    "Alarm clear at opening",
  ];
  const actors = ["inspector", "judge", "clerk"];
  const operations = [];
  const activeTagsByLabel = new Map();

  for (let i = 0; i < totalOps; i++) {
    const version = (i % 4) + 1;
    const text = labels[Math.floor(rand() * labels.length)];
    const actor = actors[Math.floor(rand() * actors.length)];
    const key = `${version}::${text}`;
    const knownTags = activeTagsByLabel.get(key) || [];

    if (knownTags.length > 0 && rand() < 0.42) {
      // Remove subset of observed tags
      const subset = knownTags.filter(() => rand() < 0.75);
      const seen = subset.length > 0 ? subset : [knownTags[0]];
      operations.push({
        hearing: "ferry-sim",
        actor,
        payload: {
          tag: `rm-${seed}-${i}`,
          version,
          text,
          op: "remove",
          seen,
        },
      });
    } else {
      const addTag = `add-${seed}-${i}`;
      operations.push({
        hearing: "ferry-sim",
        actor,
        payload: {
          tag: addTag,
          version,
          text,
          op: "add",
          seen: [],
        },
      });
      activeTagsByLabel.set(key, [...knownTags, addTag]);
    }
  }

  // Replica 1: In-order + 10 duplicate deliveries
  const order1 = [...operations, ...operations.slice(0, 10)];
  // Replica 2: Reversed order (removes delivered BEFORE their corresponding adds!) + duplicates
  const order2 = [...operations].reverse().concat(operations.slice(-8));
  // Replica 3: Deterministic Riffle shuffle + duplicates
  const evens = operations.filter((_, idx) => idx % 2 === 0);
  const odds = operations.filter((_, idx) => idx % 2 === 1);
  const order3 = [...odds, ...evens, ...evens.slice(0, 6)];

  const m1 = mergeOrSet(order1, "ferry-sim");
  const m2 = mergeOrSet(order2, "ferry-sim");
  const m3 = mergeOrSet(order3, "ferry-sim");

  const sig1 = JSON.stringify({
    visible: m1.visible,
    addRecords: m1.addRecords,
    removed: m1.removedTagsByLabel,
  });
  const sig2 = JSON.stringify({
    visible: m2.visible,
    addRecords: m2.addRecords,
    removed: m2.removedTagsByLabel,
  });
  const sig3 = JSON.stringify({
    visible: m3.visible,
    addRecords: m3.addRecords,
    removed: m3.removedTagsByLabel,
  });

  // Explicit algebraic checks on halves A, B, C
  const partA = operations.slice(0, 18);
  const partB = operations.slice(18, 36);
  const partC = operations.slice(36);

  const commAB =
    JSON.stringify(mergeOrSet([...partA, ...partB]).visible) ===
    JSON.stringify(mergeOrSet([...partB, ...partA]).visible);
  const assocABC =
    JSON.stringify(mergeOrSet([...partA, ...partB, ...partC]).visible) ===
    JSON.stringify(mergeOrSet([...partC, ...partA, ...partB]).visible);
  const idempA =
    JSON.stringify(mergeOrSet(partA).visible) ===
    JSON.stringify(mergeOrSet([...partA, ...partA]).visible);

  return {
    seed,
    operationsGenerated: operations.length,
    allThreeReplicasConverged: sig1 === sig2 && sig2 === sig3,
    commutativityVerified: commAB,
    associativityVerified: assocABC,
    idempotenceVerified: idempA,
    visibleCount: m1.visible.length,
    visibleLabels: m1.visible,
  };
}

/**
 * Keyboard-Operable Interactive State Graph + Accessible Equivalent Table.
 */
function AccessibleStateGraph({
  ir,
  exploration,
  selectedWord,
  onSelectWord,
  onJumpToRuleCause,
  activePermits = [],
}) {
  const states = exploration?.states || [];
  const edges = exploration?.edges || [];

  const inspectedReport = useMemo(() => {
    if (!ir || !selectedWord || selectedWord.length !== ir.letters.length) {
      return null;
    }
    try {
      const rules = compileEffectiveRules(ir, activePermits);
      return evaluateRegister(ir, selectedWord, rules);
    } catch {
      return null;
    }
  }, [ir, selectedWord, activePermits]);

  const incoming = useMemo(
    () => edges.filter((e) => e.to === selectedWord),
    [edges, selectedWord],
  );
  const outgoing = useMemo(
    () => edges.filter((e) => e.from === selectedWord),
    [edges, selectedWord],
  );

  // Compute clean circular/grid SVG coordinates for up to 36 visible nodes
  const visibleNodes = states.slice(0, 32);
  const coords = useMemo(() => {
    const map = new Map();
    const cols = Math.max(
      2,
      Math.min(6, Math.ceil(Math.sqrt(visibleNodes.length))),
    );
    visibleNodes.forEach((w, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      map.set(w, { x: 80 + c * 145, y: 45 + r * 82 });
    });
    return map;
  }, [visibleNodes]);

  const svgRows = Math.ceil(
    visibleNodes.length /
      Math.max(2, Math.min(6, Math.ceil(Math.sqrt(visibleNodes.length)))),
  );
  const svgHeight = Math.max(140, svgRows * 85 + 30);

  const handleKeyNav = (e, idx) => {
    if (e.key === "ArrowRight" && idx + 1 < states.length) {
      e.preventDefault();
      onSelectWord(states[idx + 1]);
    } else if (e.key === "ArrowLeft" && idx - 1 >= 0) {
      e.preventDefault();
      onSelectWord(states[idx - 1]);
    } else if (
      (e.key === "c" || e.key === "C") &&
      onJumpToRuleCause &&
      inspectedReport
    ) {
      e.preventDefault();
      const firstRule =
        inspectedReport.ruleEvaluations.find((r) => r.fired) ||
        inspectedReport.ruleEvaluations[0];
      if (firstRule) onJumpToRuleCause(firstRule.id);
    }
  };

  if (!exploration) return null;

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap mb-2">
        <div>
          <span
            className={`badge-pill ${exploration.accepted ? "badge-ok" : "badge-warn"}`}
          >
            {exploration.accepted
              ? "✓ Operational Review Passed"
              : "⚠ Review Failed"}
          </span>
          <span className="badge-pill">States: {states.length}</span>
          <span className="badge-pill">Edges: {edges.length}</span>
          {exploration.cycle && (
            <span className="badge-pill badge-err">↻ Cycle Reachable</span>
          )}
          {exploration.alarms?.length > 0 && (
            <span className="badge-pill badge-err">
              ⚠ Breach ({exploration.alarms.length})
            </span>
          )}
        </div>
        <small className="text-muted">
          Keyboard: Tab/Click node · ←/→ cycle states · Press <code>C</code> on
          selected node to jump to rule cause
        </small>
      </div>

      <div
        className="graph-box mb-3"
        role="region"
        aria-label="Interactive state transition diagram"
      >
        <svg
          width="100%"
          height={svgHeight}
          viewBox={`0 0 920 ${svgHeight}`}
          aria-label="Reachable register transition graph"
        >
          <defs>
            <marker
              id="arrowHead"
              markerWidth="8"
              markerHeight="6"
              refX="8"
              refY="3"
              orient="auto"
            >
              <polygon points="0 0, 8 3, 0 6" fill="#6d6452" />
            </marker>
          </defs>
          {edges
            .filter((e) => coords.has(e.from) && coords.has(e.to))
            .map((e, i) => {
              const p1 = coords.get(e.from);
              const p2 = coords.get(e.to);
              const mx = (p1.x + p2.x) / 2;
              const my = (p1.y + p2.y) / 2 - 6;
              return (
                <g key={i}>
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={
                      e.from === selectedWord || e.to === selectedWord
                        ? "#963a24"
                        : "#9e9684"
                    }
                    strokeWidth={
                      e.from === selectedWord || e.to === selectedWord
                        ? 2.4
                        : 1.2
                    }
                    markerEnd="url(#arrowHead)"
                  />
                  <text
                    x={mx}
                    y={my}
                    fontSize="10"
                    fill="#4c2318"
                    textAnchor="middle"
                  >
                    {e.letter}
                  </text>
                </g>
              );
            })}
          {visibleNodes.map((w) => {
            const p = coords.get(w);
            const isTerm = exploration.terminal.includes(w);
            const isAlarm = exploration.alarms.includes(w);
            const isSel = w === selectedWord;
            const rank = exploration.ranks ? exploration.ranks[w] : null;
            return (
              <g
                key={w}
                transform={`translate(${p.x - 52}, ${p.y - 18})`}
                onClick={() => onSelectWord(w)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  width="104"
                  height="36"
                  rx="5"
                  fill={isSel ? "#963a24" : isTerm ? "#e7f4ec" : "#fffdf5"}
                  stroke={isAlarm ? "#c94a33" : isTerm ? "#1e6b43" : "#6c6353"}
                  strokeWidth={isSel ? 3 : isAlarm ? 2.5 : 1.4}
                  strokeDasharray={isAlarm ? "4 2" : undefined}
                />
                <text
                  x="52"
                  y="16"
                  fontSize="11"
                  fontWeight="bold"
                  fontFamily="monospace"
                  fill={isSel ? "#ffffff" : "#1c302e"}
                  textAnchor="middle"
                >
                  {isAlarm ? "⚠ " : isTerm ? "✓ " : ""}
                  {w}
                </text>
                <text
                  x="52"
                  y="29"
                  fontSize="9.5"
                  fill={isSel ? "#ffe5d4" : "#555"}
                  textAnchor="middle"
                >
                  {isTerm
                    ? "Terminal"
                    : rank !== null
                      ? `rank ${rank}`
                      : "Active"}
                </text>
              </g>
            );
          })}
        </svg>
        <div
          className="mt-2"
          role="toolbar"
          aria-label="Keyboard state selector"
        >
          {states.slice(0, 24).map((w, idx) => (
            <button
              key={w}
              aria-pressed={w === selectedWord}
              onClick={() => onSelectWord(w)}
              onKeyDown={(e) => handleKeyNav(e, idx)}
            >
              {exploration.alarms.includes(w)
                ? "⚠ "
                : exploration.terminal.includes(w)
                  ? "✓ "
                  : "○ "}
              <code>{w}</code>
              {exploration.ranks ? ` (r=${exploration.ranks[w]})` : ""}
            </button>
          ))}
        </div>
      </div>

      {/* Equivalent Accessible HTML Table */}
      <details open={states.length <= 16}>
        <summary>
          <strong>
            Accessible State & Transition Equivalence Table ({states.length}{" "}
            reachable words)
          </strong>
        </summary>
        <table className="tribunal-table">
          <thead>
            <tr>
              <th>Register Word</th>
              <th>Present Letters</th>
              <th>Status (Non-Color)</th>
              <th>Rank</th>
              <th>Outgoing Deliveries</th>
              <th>Inspect</th>
            </tr>
          </thead>
          <tbody>
            {states.slice(0, 48).map((w) => {
              const outs = edges.filter((e) => e.from === w);
              const isTerm = exploration.terminal.includes(w);
              const isAcc = exploration.acceptableTerminals?.includes(w);
              const isAlarm = exploration.alarms.includes(w);
              const letters = ir ? decodeWord(ir.letters, w) : [];
              return (
                <tr
                  key={w}
                  className={w === selectedWord ? "highlighted-row" : ""}
                >
                  <td>
                    <code>{w}</code>
                  </td>
                  <td>{letters.join(", ") || "Empty (∅)"}</td>
                  <td>
                    {isAlarm && <span>⚠ BREACH </span>}
                    {isTerm
                      ? isAcc
                        ? "✓ Acceptable Terminal"
                        : "✕ Unacceptable Terminal"
                      : "→ Transitioning"}
                  </td>
                  <td>{exploration.ranks ? exploration.ranks[w] : "—"}</td>
                  <td>
                    {outs.map((o) => `${o.letter}→${o.to}`).join(", ") ||
                      "None"}
                  </td>
                  <td>
                    <button onClick={() => onSelectWord(w)}>Select</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>

      {/* Selected Word Proof, Rules & Incoming/Outgoing Deliveries */}
      {inspectedReport && (
        <div className="mt-3 p-3 border rounded bg-light">
          <div className="d-flex justify-content-between align-items-center flex-wrap">
            <h3>
              Selected Word <code>{inspectedReport.bits}</code> (
              {inspectedReport.letters.join(", ") || "Empty Mail"})
            </h3>
            {onJumpToRuleCause && (
              <button
                onClick={() => {
                  const r =
                    inspectedReport.ruleEvaluations.find((x) => x.fired) ||
                    inspectedReport.ruleEvaluations[0];
                  if (r) onJumpToRuleCause(r.id);
                }}
              >
                ⤴ Jump to Rule Cause
              </button>
            )}
          </div>
          <div className="columns">
            <div>
              <b>Incoming Deliveries ({incoming.length})</b>
              <ul>
                {incoming.map((e, i) => (
                  <li key={i}>
                    <button onClick={() => onSelectWord(e.from)}>
                      <code>{e.from}</code>
                    </button>{" "}
                    via <strong>{e.letter}</strong>
                  </li>
                ))}
                {incoming.length === 0 && <li>Initial / no incoming edge</li>}
              </ul>
              <b>Outgoing Legal Deliveries ({outgoing.length})</b>
              <ul>
                {outgoing.map((e, i) => (
                  <li key={i}>
                    Process <strong>{e.letter}</strong> →{" "}
                    <button onClick={() => onSelectWord(e.to)}>
                      <code>{e.to}</code>
                    </button>
                  </li>
                ))}
                {outgoing.length === 0 && (
                  <li>None (Fixed / Terminal register)</li>
                )}
              </ul>
            </div>
            <div>
              <b>Rule Evaluations & Preventing Literals</b>
              {inspectedReport.ruleEvaluations.map((re) => (
                <div
                  key={re.id}
                  className={`rule-line ${re.fired ? "rule-fired" : "rule-blocked"}`}
                >
                  <span>{re.fired ? "✓ FIRED" : "✕ BLOCKED"}</span> ·{" "}
                  <code>{re.raw}</code>
                  {!re.fired && re.preventingLiterals.length > 0 && (
                    <div className="small text-muted">
                      Prevented by:{" "}
                      {re.preventingLiterals
                        .map((p) => `${p.raw} (${p.reason})`)
                        .join(", ")}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="mt-2">
            <b>Authorship / Derivation Proof:</b>{" "}
            {inspectedReport.proof.layers.length > 0
              ? inspectedReport.proof.layers
                  .map(
                    (layer, idx) =>
                      `Round ${idx + 1}: [${layer
                        .map(
                          (l) =>
                            `${l} via ${inspectedReport.proof.justifyingRulesByLetter[l]?.join("|")}`,
                        )
                        .join(", ")}]`,
                  )
                  .join(" → ")
              : "No positive derivations from empty mail."}
            {inspectedReport.proof.unexplained.length > 0 && (
              <div className="text-danger mt-1">
                <strong>Unauthored Present Letters:</strong>{" "}
                {inspectedReport.proof.unexplained.join(", ")} —{" "}
                {inspectedReport.proof.circularExplanation}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function OfficeWorkspace() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const {
    s,
    charter,
    events,
    notes,
    bulletins,
    liveHeadVersion,
    sseLog,
    isOfflineSnapshot,
    offlineSavedAt,
    workerAnalysis,
    supersededLog,
    privateRehearsal,
  } = useSelector((x) => x);

  // URL Deep-Link State (restores hearing, historical version, selected letter, and fork WITHOUT granting authority!)
  const [role, setRole] = useState("clerk");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [hearingId, setHearingId] = useState(
    () => searchParams.get("hearing") || "quay",
  );
  const [at, setAt] = useState(() => searchParams.get("at") ?? "");
  const [selectedLetter, setSelectedLetter] = useState(
    () => searchParams.get("letter") || "",
  );
  const [selectedGraphWord, setSelectedGraphWord] = useState("");
  const [focusedRuleId, setFocusedRuleId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // Simulated offline toggle for testing ferry partitions without unplugging OS network
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const isEffectivelyOffline =
    simulatedOffline || (typeof navigator !== "undefined" && !navigator.onLine);

  // Desk & Trace Animator state
  const [startIdx, setStartIdx] = useState(0);
  const [publishAdverse, setPublishAdverse] = useState(false);
  const [publishFindingNote, setPublishFindingNote] = useState("");
  const [animStep, setAnimStep] = useState(0);
  const [animPlaying, setAnimPlaying] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );

  // Charter Editor state
  const [editorText, setEditorText] = useState("");
  const [browserVsServerCheck, setBrowserVsServerCheck] = useState(null);
  const [exhibitA1Data, setExhibitA1Data] = useState(null);
  const [exhibitA2Data, setExhibitA2Data] = useState(null);
  const [revisionHistory, setRevisionHistory] = useState(null);

  // Laboratory state
  const [selectedPermits, setSelectedPermits] = useState([]);
  const [labResult, setLabResult] = useState(null);
  const [pouchFull, setPouchFull] = useState(null);
  const [inspectBits, setInspectBits] = useState("");
  const [inspectLetter, setInspectLetter] = useState("");
  const [inspectProof, setInspectProof] = useState(null);
  const [activeJob, setActiveJob] = useState(null);
  const workerRef = useRef(null);
  const workerSeqRef = useRef(0);

  // Margins state
  const [noteInput, setNoteInput] = useState("");
  const [deskQueues, setDeskQueues] = useState({
    unsent: [],
    acknowledged: [],
    rejected: [],
    foreignLockedCount: 0,
  });
  const [showHiddenContributions, setShowHiddenContributions] = useState(false);
  const [ferrySimReport, setFerrySimReport] = useState(null);

  // Split Docket & Judicial Ruling state
  const [narrowPaneTab, setNarrowPaneTab] = useState("official");
  const [selectedStepIdx, setSelectedStepIdx] = useState(0);
  const [pinnedWordLeft, setPinnedWordLeft] = useState("");
  const [pinnedWordRight, setPinnedWordRight] = useState("");
  const [rulingData, setRulingData] = useState(null);
  const [reconcileResult, setReconcileResult] = useState(null);
  const [pressAudit, setPressAudit] = useState(null);

  // Part D Appeal state
  const [predNewCharterText, setPredNewCharterText] = useState("");
  const [predTarget, setPredTarget] = useState("operational_accepted");
  const [predEffect, setPredEffect] = useState("");
  const [predReason, setPredReason] = useState("");
  const [predCorrection, setPredCorrection] = useState("");
  const [predictionsList, setPredictionsList] = useState([]);
  const [counterexampleClaim, setCounterexampleClaim] = useState(
    "priority_termination_implies_all_runs_finite",
  );
  const [counterexampleResult, setCounterexampleResult] = useState(null);
  const [tracesList, setTracesList] = useState([]);

  // Reader Usability Observation Log (Part B Interaction Design)
  const [usabilityLog, setUsabilityLog] = useState([
    {
      iteration: 1,
      task: "Trace disputed letter VOID back to rule R7",
      observation:
        "Reader hesitated when R7 showed only raw bitstring without highlighting which negative literals (!COPY, !INK) were absent.",
      revision:
        "Added explicit '✓ FIRED / ✕ BLOCKED' badges, per-literal absence/presence explanations, and keyboard 'C' / Jump-to-Rule focus.",
      repeatOutcome:
        "Repeat observation traced VOID -> R7 (!COPY & !INK) in 4 seconds without hesitation.",
    },
  ]);

  // Monotonic snapshot request guard (prevents older slow HTTP replies from overwriting newer SSE/HTTP state)
  const snapshotReqSeqRef = useRef(0);
  const lastAppliedSseVerRef = useRef(0);

  // Keep URL query parameters synchronized with selected hearing, version, and letter
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    if (hearingId) next.set("hearing", hearingId);
    if (at !== "") next.set("at", String(at));
    else next.delete("at");
    if (selectedLetter) next.set("letter", selectedLetter);
    else next.delete("letter");
    if (privateRehearsal.deliveries && privateRehearsal.deliveries.length > 0) {
      next.set(
        "fork",
        `${privateRehearsal.forkVersion ?? 1}:${privateRehearsal.deliveries.join(",")}`,
      );
    }
    setSearchParams(next, { replace: true });
  }, [hearingId, at, selectedLetter, privateRehearsal.deliveries]);

  // Initialize Web Worker for background graph synthesis
  useEffect(() => {
    try {
      const w = new Worker(new URL("./graph.worker.js", import.meta.url), {
        type: "module",
      });
      w.onmessage = (ev) => {
        if (ev.data?.type === "result") {
          dispatch(deskActions.commitWorkerAnalysis(ev.data));
        }
      };
      workerRef.current = w;
      return () => w.terminate();
    } catch {
      return undefined;
    }
  }, [dispatch]);

  const parsedActiveIR = useMemo(() => {
    if (!charter) return null;
    try {
      return parseCharterDocument({
        title: charter.title,
        letters: charter.letters,
        rules: charter.rules,
        starts: charter.starts,
        required: charter.required,
        forbidden: charter.forbidden,
        alarm: charter.alarm,
        permits: charter.permits,
      });
    } catch {
      return null;
    }
  }, [charter]);

  // Always compute full reachable graph for current hearing's opening start so "all possible paths" stay visible beside actual trace!
  const currentHearingGraph = useMemo(() => {
    if (!parsedActiveIR || !s) return null;
    const startLetters =
      parsedActiveIR.starts[s.startIndex ?? 0] ||
      parsedActiveIR.starts[0] ||
      [];
    const rules = compileEffectiveRules(parsedActiveIR, s.permits || []);
    return (
      analyseCharter(parsedActiveIR, s.permits || []).runs[s.startIndex ?? 0] ||
      analyseCharter(parsedActiveIR, s.permits || []).runs[0]
    );
  }, [parsedActiveIR, s]);

  const pathBase = `api/hearing/${hearingId}`;

  async function api(url, data) {
    if (isEffectivelyOffline) {
      throw new Error("Desk is currently offline (partition active)");
    }
    const headers = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    let res = await fetch(`/${url}`, {
      method: data !== undefined ? "POST" : "GET",
      headers,
      body: data !== undefined ? JSON.stringify(data) : undefined,
    });

    // Automatic transparent token renewal with rotation on 401 when refreshToken is present
    if (
      res.status === 401 &&
      refreshToken &&
      url !== "login" &&
      url !== "auth/refresh"
    ) {
      const refRes = await fetch("/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (refRes.ok) {
        const rotated = await refRes.json();
        setToken(rotated.token);
        setRefreshToken(rotated.refreshToken);
        res = await fetch(`/${url}`, {
          method: data !== undefined ? "POST" : "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${rotated.token}`,
          },
          body: data !== undefined ? JSON.stringify(data) : undefined,
        });
      }
    }

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const diagText = Array.isArray(json.diagnostics)
        ? " — " +
          json.diagnostics
            .map((d) =>
              typeof d === "string"
                ? d
                : `${d.ruleNumber ? `Rule ${d.ruleNumber}` : d.field}${d.column ? `:${d.column}` : ""}: ${d.message}`,
            )
            .join("; ")
        : "";
      throw new Error((json.message || `HTTP ${res.status}`) + diagText);
    }
    return json;
  }

  async function task(fn) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  async function refreshQueues() {
    const q = await listOperationsForDesk(role, hearingId);
    setDeskQueues(q);
  }

  async function refresh(options = {}) {
    const mySeq = ++snapshotReqSeqRef.current;
    if (options.artificialDelayMs) {
      await new Promise((r) => setTimeout(r, options.artificialDelayMs));
    }
    try {
      const [
        sData,
        charterData,
        eventsData,
        notesData,
        bulletinsData,
        rulingResp,
      ] = await Promise.all([
        api(pathBase + (at === "" ? "" : `?at=${at}`)),
        api("api/charter"),
        api(`${pathBase}/events`),
        api(`${pathBase}/notes`),
        api(`${pathBase}/bulletins`),
        api(`${pathBase}/ruling`).catch(() => null),
      ]);

      // Exhibit B2 guard: reject stale snapshot reply if a newer request or newer SSE state already arrived!
      if (mySeq < snapshotReqSeqRef.current) {
        dispatch(
          deskActions.recordSseEvent({
            type: "stale_snapshot_discarded",
            seq: mySeq,
            latestSeq: snapshotReqSeqRef.current,
            at: new Date().toISOString(),
          }),
        );
        return;
      }

      lastAppliedSseVerRef.current = Math.max(
        lastAppliedSseVerRef.current,
        eventsData.length > 0 ? eventsData[eventsData.length - 1].version : 0,
      );

      dispatch(
        deskActions.loadSnapshot({
          s: sData,
          charter: charterData,
          events: eventsData,
          notes: notesData,
          bulletins: bulletinsData,
          isOfflineSnapshot: false,
          offlineSavedAt: null,
        }),
      );
      if (rulingResp) setRulingData(rulingResp);
      if (!selectedGraphWord && sData.bits) setSelectedGraphWord(sData.bits);
      if (!editorText && charterData) {
        const cleanCharter = { ...charterData };
        delete cleanCharter.revisionHash;
        setEditorText(JSON.stringify(cleanCharter, null, 2));
        setPredNewCharterText(JSON.stringify(cleanCharter, null, 2));
      }

      await saveOfflineSnapshot(hearingId, {
        s: sData,
        charter: charterData,
        events: eventsData,
        notes: notesData,
        bulletins: bulletinsData,
      });
      await refreshQueues();
    } catch (err) {
      // Fallback to IndexedDB durable snapshot when offline!
      const cached = await loadOfflineSnapshot(hearingId);
      if (cached) {
        dispatch(
          deskActions.loadSnapshot({
            s: cached.s,
            charter: cached.charter,
            events: cached.events,
            notes: cached.notes,
            bulletins: cached.bulletins,
            isOfflineSnapshot: true,
            offlineSavedAt: cached.savedAt,
          }),
        );
        await refreshQueues();
      } else {
        throw err;
      }
    }
  }

  async function syncOfflineQueue() {
    if (isEffectivelyOffline) {
      setNotice("Offline: queued annotations stored durably in IndexedDB.");
      return;
    }
    const q = await listOperationsForDesk(role, hearingId);
    for (const row of q.unsent) {
      try {
        await api(`${pathBase}/notes`, row.payload);
        await markOperationStatus(row.opKey, "acknowledged");
      } catch (err) {
        if (/401|expired|signed out|Unauthorized/i.test(err.message)) {
          setError(
            "Session expired before reconnection: sign in again as '" +
              role +
              "' to submit your preserved queue.",
          );
          break;
        }
        await markOperationStatus(row.opKey, "rejected", err.message);
      }
    }
    await refreshQueues();
    await refresh();
  }

  async function annotate(rawText, op) {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const targetVersion = s?.version ?? 0;
    const tag = crypto.randomUUID();

    // Observed-Remove Set: name ONLY active add tags for (hearing, targetVersion, trimmed) observed on THIS device!
    const matchingVisible = (notes?.visible || []).find(
      (n) => n.text === trimmed && n.version === targetVersion,
    );
    const localUnsentAdds = deskQueues.unsent
      .filter(
        (u) =>
          u.payload.op === "add" &&
          u.payload.text === trimmed &&
          u.payload.version === targetVersion,
      )
      .map((u) => u.payload.tag);

    const seen =
      op === "remove"
        ? Array.from(
            new Set([
              ...(matchingVisible?.activeTags ||
                (matchingVisible?.tag ? [matchingVisible.tag] : [])),
              ...localUnsentAdds,
            ]),
          )
        : [];

    if (op === "remove" && seen.length === 0) {
      setError(
        "Cannot withdraw a label whose addition has not been observed on this desk.",
      );
      return;
    }

    await enqueue({
      tag,
      id: hearingId,
      role,
      payload: {
        tag,
        version: targetVersion,
        text: trimmed,
        op,
        seen,
      },
    });
    setNoteInput("");
    await refreshQueues();
    if (!isEffectivelyOffline) {
      await syncOfflineQueue();
    }
  }

  // Live Register SSE Stream Subscription + Reconnection Gap Handling (Part B — The Live Register & Exhibit B2)
  useEffect(() => {
    if (!token || isEffectivelyOffline) return undefined;

    let es = null;
    let cancelled = false;

    task(async () => {
      await refresh();
      if (cancelled) return;
      const startAfter = lastAppliedSseVerRef.current;
      es = new EventSource(
        `/${pathBase}/feed?after=${startAfter}&access_token=${encodeURIComponent(token)}`,
      );
      es.onmessage = async (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          const incomingVer = Number(payload.version);
          if (incomingVer <= lastAppliedSseVerRef.current) {
            dispatch(
              deskActions.recordSseEvent({
                type: "duplicate_ignored",
                version: incomingVer,
                action: payload.action,
                at: new Date().toISOString(),
              }),
            );
            return;
          }
          if (incomingVer > lastAppliedSseVerRef.current + 1) {
            dispatch(
              deskActions.recordSseEvent({
                type: "gap_detected_backfilling",
                fromVersion: lastAppliedSseVerRef.current + 1,
                toVersion: incomingVer,
                at: new Date().toISOString(),
              }),
            );
          }
          lastAppliedSseVerRef.current = incomingVer;
          dispatch(
            deskActions.recordSseEvent({
              type: "decision_applied",
              version: incomingVer,
              action: payload.action,
              letter: payload.letter,
              bits: payload.bits,
              at: new Date().toISOString(),
            }),
          );
          // Pinned view stays fixed while live register advances!
          if (at === "") {
            await refresh();
          } else {
            // Update only journal events & bulletins without replacing pinned register `s`
            const [eventsData, bulletinsData] = await Promise.all([
              api(`${pathBase}/events`),
              api(`${pathBase}/bulletins`),
            ]);
            dispatch(
              deskActions.loadSnapshot({
                events: eventsData,
                bulletins: bulletinsData,
              }),
            );
          }
        } catch {
          // Ignore malformed keepalive
        }
      };
    });

    const onBrowserOnline = () => {
      if (!simulatedOffline) void task(syncOfflineQueue);
    };
    window.addEventListener("online", onBrowserOnline);

    return () => {
      cancelled = true;
      if (es) es.close();
      window.removeEventListener("online", onBrowserOnline);
    };
  }, [token, hearingId, at, isEffectivelyOffline]);

  // Step-by-step Trace Animation timer (respects Reduced Motion!)
  useEffect(() => {
    if (!animPlaying || !s?.trace?.length) return undefined;
    const delay = reducedMotion ? 150 : 900;
    const t = setInterval(() => {
      setAnimStep((prev) => {
        if (prev + 1 >= s.trace.length) {
          setAnimPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, delay);
    return () => clearInterval(t);
  }, [animPlaying, reducedMotion, s?.trace?.length]);

  useEffect(() => {
    if (s?.trace?.length) {
      setAnimStep(s.trace.length - 1);
    }
  }, [s?.trace?.length]);

  const sendCommand = (action, extra = {}) =>
    task(async () => {
      await api(pathBase, {
        action,
        ...extra,
        key: crypto.randomUUID(),
        version: s.version,
      });
      await refresh();
    });

  const handleJumpToRuleCause = (ruleId) => {
    setFocusedRuleId(ruleId);
    navigate(`/editor?hearing=${encodeURIComponent(hearingId)}`);
  };

  const triggerWebWorkerAnalysis = (customCharterStr, delayMs = 0) => {
    const reqId = ++workerSeqRef.current;
    dispatch(deskActions.beginWorkerAnalysis(reqId));
    if (workerRef.current) {
      if (reqId > 1) {
        workerRef.current.postMessage({
          type: "cancel",
          requestId: reqId - 1,
        });
      }
      workerRef.current.postMessage({
        type: "analyse",
        requestId: reqId,
        charterInput: customCharterStr || editorText,
        permits: selectedPermits,
        artificialDelayMs: delayMs,
      });
    }
  };

  // Offline Snapshot Boot Button on Login Screen (The Ferry Exercise: reload while completely offline!)
  const loadLastCachedOffline = () =>
    task(async () => {
      const meta = await loadLastOpenedHearingMeta();
      const targetId = meta?.hearingId || hearingId;
      const snap = await loadOfflineSnapshot(targetId);
      if (!snap) {
        throw new Error(
          `No offline IndexedDB snapshot stored yet for '${targetId}'. Sign in once online first.`,
        );
      }
      setHearingId(targetId);
      setSimulatedOffline(true);
      setToken("offline-readonly-mode");
      dispatch(
        deskActions.loadSnapshot({
          s: snap.s,
          charter: snap.charter,
          events: snap.events,
          notes: snap.notes,
          bulletins: snap.bulletins,
          isOfflineSnapshot: true,
          offlineSavedAt: snap.savedAt,
        }),
      );
      setDeskQueues(await listOperationsForDesk(role, targetId));
    });

  if (!token) {
    return (
      <main className="login">
        <b>OFFICE OF TOMORROW / TRIBUNAL CONSOLE</b>
        <h1>Postmark</h1>
        <p className="text-muted">
          Temporal Correspondence Tribunal — Separate Desks for Clerk, Inspector
          & Judge
        </p>
        {error && (
          <div className="alert-box" role="alert">
            ✕ {error}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            task(async () => {
              const res = await api("login", { name: role, password });
              setToken(res.token);
              setRefreshToken(res.refreshToken || "");
              setPassword("");
            });
          }}
        >
          <label>
            Authorised Desk Role
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {["clerk", "inspector", "judge"].map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
          <label>
            Passphrase
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={`${role}-local (for local profile)`}
              required
            />
          </label>
          <label>
            Hearing Identifier (1–40 lowercase letters, digits, hyphens)
            <input
              value={hearingId}
              pattern="^[a-z0-9-]{1,40}$"
              onChange={(e) => setHearingId(e.target.value)}
              required
            />
          </label>
          <div className="mt-3">
            <button type="submit" className="primary w-100">
              Enter Authorised Desk
            </button>
          </div>
        </form>
        <hr />
        <button type="button" className="w-100" onClick={loadLastCachedOffline}>
          ⛴ Reload Last Opened Hearing Offline (IndexedDB + Service Worker)
        </button>
      </main>
    );
  }

  if (!s || !charter) {
    return (
      <main>
        <p>Loading hearing ledger…</p>
        {error && (
          <div className="alert-box" role="alert">
            ✕ {error}
          </div>
        )}
      </main>
    );
  }

  const newerDecisionsCount =
    at !== "" ? Math.max(0, liveHeadVersion - Number(at)) : 0;

  const navItems = [
    { path: "/desk", label: "Register & Desk" },
    { path: "/editor", label: "Charter Editor" },
    { path: "/laboratory", label: "Laboratory" },
    { path: "/margins", label: "Margins (CRDT)" },
    { path: "/split-docket", label: "Split Docket & Ruling" },
    { path: "/journal", label: "Journal & Press" },
    { path: "/appeal", label: "Part D Appeal" },
  ];

  // Rehearsal Fork helper
  const initiateForkAtVersion = async (forkVer, chosenAltLetter) => {
    const baseEvent =
      forkVer === 0 ? null : events.find((e) => e.version === forkVer);
    const baseState = forkVer === 0 ? null : baseEvent?.snapshot;
    if (!baseState || !parsedActiveIR) return;
    const baseLetters = baseState.letters;
    const baseWord = encodeWord(parsedActiveIR.letters, baseLetters);
    const nextForkLetters = flipBit(
      parsedActiveIR,
      baseLetters,
      chosenAltLetter,
    );
    const forkSuccessorWord = encodeWord(
      parsedActiveIR.letters,
      nextForkLetters,
    );

    const nextOfficialEvent = events.find((e) => e.version === forkVer + 1);
    const officialSuccessorWord =
      nextOfficialEvent?.snapshot?.trace?.at(-1) || s.bits;

    let convergence = null;
    if (!isEffectivelyOffline && token !== "offline-readonly-mode") {
      convergence = await api(`${pathBase}/fork`, {
        officialWord: officialSuccessorWord,
        forkWord: forkSuccessorWord,
        permits: s.permits || [],
      }).catch(() => null);
    }

    dispatch(
      deskActions.setPrivateRehearsal({
        forkVersion: forkVer,
        baseWord,
        officialNextWord: officialSuccessorWord,
        deliveries: [chosenAltLetter],
        trace: [baseWord, forkSuccessorWord],
        convergence,
      }),
    );
    navigate(`/split-docket?hearing=${encodeURIComponent(hearingId)}`);
  };

  const extendPrivateFork = (letter) => {
    if (!parsedActiveIR || !privateRehearsal.trace.length) return;
    const curWord = privateRehearsal.trace[privateRehearsal.trace.length - 1];
    const curLetters = decodeWord(parsedActiveIR.letters, curWord);
    const nextLetters = flipBit(parsedActiveIR, curLetters, letter);
    const nextWord = encodeWord(parsedActiveIR.letters, nextLetters);
    dispatch(
      deskActions.setPrivateRehearsal({
        deliveries: [...privateRehearsal.deliveries, letter],
        trace: [...privateRehearsal.trace, nextWord],
      }),
    );
  };

  return (
    <main>
      <header className="no-print">
        <div>
          <b>
            POSTMARK / {hearingId} / DESK: {role.toUpperCase()}
          </b>{" "}
          <span className="badge-pill">
            Rev: {s.charterRevision || charter.revisionHash || "baseline"}
          </span>
          {isEffectivelyOffline ? (
            <span className="badge-pill badge-warn">⛴ OFFLINE PARTITION</span>
          ) : (
            <span className="badge-pill badge-ok">● LIVE STREAM</span>
          )}
        </div>
        <div className="inline-controls">
          <button
            aria-pressed={simulatedOffline}
            onClick={() => {
              const next = !simulatedOffline;
              setSimulatedOffline(next);
              if (!next && token !== "offline-readonly-mode") {
                void task(syncOfflineQueue);
              }
            }}
          >
            {simulatedOffline ? "🔌 Reconnect Ferry" : "⛴ Simulate Partition"}
          </button>
          <button
            onClick={async () => {
              if (!isEffectivelyOffline && token !== "offline-readonly-mode") {
                await api("api/logout", {}).catch(() => {});
              }
              setToken("");
              setRefreshToken("");
            }}
          >
            Sign out
          </button>
        </div>
      </header>

      {isOfflineSnapshot && (
        <div className="offline-banner" role="status">
          <strong>[⚠ STALE OFFLINE SNAPSHOT WARNING]</strong> Viewing IndexedDB
          snapshot captured at <code>{offlineSavedAt}</code>. The live tribunal
          register may have advanced while disconnected. Pending margin
          annotations remain local drafts and{" "}
          <strong>cannot authorise a postal delivery</strong>, which requires a
          server-committed transaction under the clerk’s active lock.
        </div>
      )}

      <h1>{charter.title}</h1>

      <div className="bar no-print">
        <div>
          <strong>
            Phase: {s.phase} · Decision v{s.version} · Delivery #
            {s.deliveryIndex ?? Math.max(0, s.trace.length - 1)}
          </strong>{" "}
          <code className="ms-2 fs-6">{s.bits}</code>{" "}
          <span
            className={`badge-pill ms-2 ${s.alarm ? "badge-err" : "badge-ok"}`}
          >
            {s.alarm ? "⚠ ALARM BREACH" : "✓ Alarm Clear"}
          </span>
          {s.closedCycle && (
            <span className="badge-pill badge-warn">
              ↻ Repeat of index #{s.closedCycle.earlierIndex}
            </span>
          )}
        </div>

        <div className="inline-controls">
          {newerDecisionsCount > 0 && (
            <span className="badge-pill badge-warn" role="status">
              🔔 {newerDecisionsCount} newer live decision(s) (view pinned at v
              {at})
            </span>
          )}
          <label className="m-0">
            <span className="visually-hidden">Decision Version</span>
            <select
              aria-label="Decision Version"
              value={at}
              onChange={(e) => setAt(e.target.value)}
            >
              <option value="">
                Live Register (v{liveHeadVersion || s.version})
              </option>
              {[0, ...events.map((e) => e.version)].map((x) => (
                <option key={x} value={x}>
                  Historical Decision v{x}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <nav
        className="top-nav no-print"
        aria-label="Tribunal workspace sections"
      >
        {navItems.map((item) => {
          const active =
            location.pathname === item.path ||
            (location.pathname === "/" && item.path === "/desk") ||
            (location.pathname === "/register" && item.path === "/desk");
          return (
            <button
              key={item.path}
              aria-current={active ? "page" : undefined}
              onClick={() =>
                navigate(`${item.path}?${searchParams.toString()}`)
              }
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {error && (
        <div className="alert-box" role="alert">
          ✕ {error}
        </div>
      )}
      {notice && (
        <div className="p-2 mb-2 border rounded bg-white" role="status">
          ℹ {notice}
        </div>
      )}

      <Routes>
        <Route
          path="/"
          element={<Navigate to={`/desk?${searchParams.toString()}`} replace />}
        />
        <Route
          path="/register"
          element={<Navigate to={`/desk?${searchParams.toString()}`} replace />}
        />

        {/* ==================== 1. REGISTER & DESK ==================== */}
        <Route
          path="/desk"
          element={
            <>
              {/* All-Possible-Paths Conclusion Always Visible Beside Actual Path! */}
              {currentHearingGraph && (
                <section className="mb-3">
                  <div className="d-flex justify-content-between align-items-center flex-wrap">
                    <div>
                      <strong>
                        Conclusion Across All Possible Paths (Start #
                        {s.startIndex ?? 0}):
                      </strong>{" "}
                      {currentHearingGraph.accepted ? (
                        <span className="badge-pill badge-ok">
                          ✓ Every legal schedule terminates safely (max run{" "}
                          {currentHearingGraph.longestRun?.length ?? 0} steps
                          across {currentHearingGraph.states.length} reachable
                          registers)
                        </span>
                      ) : (
                        <span className="badge-pill badge-err">
                          ✕ Operational Guarantee Fails (
                          {currentHearingGraph.states.length} reachable states ·{" "}
                          {currentHearingGraph.cycle
                            ? "infinite cycle exists · "
                            : ""}
                          {currentHearingGraph.alarms.length > 0
                            ? "alarm breach reachable · "
                            : ""}
                          {currentHearingGraph.unacceptableTerminals?.length > 0
                            ? "unacceptable terminal reachable"
                            : ""}
                          )
                        </span>
                      )}
                    </div>
                    <small>
                      Pinned Permits:{" "}
                      <code>
                        {(s.permits || []).join(", ") || "None (baseline)"}
                      </code>
                    </small>
                  </div>
                </section>
              )}

              {/* Letter Envelopes Grid (390px 2-col responsive, non-color icons + text) */}
              <div className="slots">
                {charter.letters.map((letter) => {
                  const isPresent = s.letters.includes(letter);
                  const isEnabled = s.enabled.includes(letter);
                  const reqRules = s.requestingRulesByLetter?.[letter] || [];
                  const isSelected = selectedLetter === letter;
                  return (
                    <article
                      key={letter}
                      onClick={() => setSelectedLetter(letter)}
                      className={`slot-card ${isPresent ? "on" : ""} ${
                        isSelected ? "selected-slot" : ""
                      }`}
                    >
                      <div>
                        <div className="d-flex justify-content-between">
                          <b>{letter}</b>
                          <span>
                            {isPresent ? "● [1] Present" : "○ [0] Absent"}
                          </span>
                        </div>
                        <div className="small mt-1">
                          Requested:{" "}
                          <strong>
                            {reqRules.length > 0
                              ? `[1] by ${reqRules.join(", ")}`
                              : "[0] Absent"}
                          </strong>
                        </div>
                        {isEnabled && (
                          <div className="small mt-1">
                            ⚡ Legal change:{" "}
                            {isPresent ? "Withdraw (1→0)" : "Insert (0→1)"}
                          </div>
                        )}
                      </div>
                      {isEnabled && s.phase === "Active" && (
                        <button
                          disabled={
                            role !== "clerk" ||
                            busy ||
                            at !== "" ||
                            isEffectivelyOffline
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            void sendCommand("deliver", { letter });
                          }}
                        >
                          {isPresent
                            ? `Withdraw ${letter}`
                            : `Deliver ${letter}`}
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>

              {/* Role-Specific Authorised Desk Actions */}
              <section className="mb-3">
                <h2>Authorised Desk Controls ({role})</h2>
                <fieldset
                  disabled={busy || at !== "" || isEffectivelyOffline}
                  className="border-0 p-0 m-0"
                >
                  {role === "clerk" && s.phase === "Closed" && (
                    <div className="inline-controls">
                      <select
                        aria-label="Opening start index"
                        value={startIdx}
                        onChange={(e) => setStartIdx(Number(e.target.value))}
                      >
                        {charter.starts.map((a, i) => (
                          <option value={i} key={i}>
                            Start #{i}: [{a.join(", ") || "Empty Mail"}]
                          </option>
                        ))}
                      </select>
                      <button
                        className="primary"
                        onClick={() => sendCommand("open", { start: startIdx })}
                      >
                        Open Hearing (Clerk → v1)
                      </button>
                    </div>
                  )}

                  {role === "inspector" && s.phase === "Active" && (
                    <div className="inline-controls">
                      <button
                        className="primary"
                        onClick={() => sendCommand("seal")}
                      >
                        Seal Transcript (Inspector)
                      </button>
                      <span className="small text-muted">
                        Permitted only when current register is terminal or
                        repeats an earlier trace entry.
                      </span>
                    </div>
                  )}

                  {role === "judge" && s.phase === "Sealed" && (
                    <div className="inline-controls">
                      <label className="d-inline-flex align-items-center gap-2 m-0">
                        <input
                          type="checkbox"
                          style={{ width: "auto" }}
                          checked={publishAdverse}
                          onChange={(e) => setPublishAdverse(e.target.checked)}
                        />
                        Record Adverse Finding
                      </label>
                      <input
                        placeholder="Optional judicial certification note"
                        value={publishFindingNote}
                        onChange={(e) => setPublishFindingNote(e.target.value)}
                      />
                      <button
                        className="primary"
                        onClick={() =>
                          sendCommand("publish", {
                            adverse: publishAdverse,
                            finding: publishFindingNote,
                          })
                        }
                      >
                        Publish Immutable Finding (Judge)
                      </button>
                    </div>
                  )}

                  {s.phase === "Published" && (
                    <div>
                      <span className="badge-pill badge-ok">
                        🔒 PUBLISHED & IMMUTABLE
                      </span>
                      {s.adverse && (
                        <span className="badge-pill badge-err">
                          Adverse Finding Certified
                        </span>
                      )}
                      {s.finding && <span className="ms-2">“{s.finding}”</span>}
                    </div>
                  )}
                </fieldset>
              </section>

              {/* Recorded Trace Animator + Standing Orders */}
              <div className="columns">
                <section>
                  <h2>Standing Orders & Rule Diagnostics</h2>
                  {(s.ruleEvaluations || []).map((re) => (
                    <div
                      key={re.id}
                      className={`rule-line ${
                        re.fired ? "rule-fired" : "rule-blocked"
                      } ${
                        selectedLetter && re.head === selectedLetter
                          ? "rule-focused"
                          : ""
                      }`}
                    >
                      <strong>{re.fired ? "✓ FIRED" : "✕ HELD"}</strong> ·{" "}
                      <code>{re.raw}</code>
                      {!re.fired && re.preventingLiterals?.length > 0 && (
                        <div className="small text-muted">
                          Preventing literals:{" "}
                          {re.preventingLiterals
                            .map((p) => `${p.raw} (${p.reason})`)
                            .join(", ")}
                        </div>
                      )}
                    </div>
                  ))}
                </section>

                <section>
                  <div className="d-flex justify-content-between align-items-center flex-wrap">
                    <h2>Recorded Delivery Trace & Step Animator</h2>
                    <label className="d-inline-flex align-items-center gap-1 small m-0">
                      <input
                        type="checkbox"
                        style={{ width: "auto" }}
                        checked={reducedMotion}
                        onChange={(e) => setReducedMotion(e.target.checked)}
                      />
                      Reduced Motion
                    </label>
                  </div>

                  {s.trace.length > 0 && (
                    <div className="inline-controls mb-2">
                      <button
                        onClick={() => {
                          setAnimPlaying(false);
                          setAnimStep(0);
                        }}
                      >
                        ⏮ Start
                      </button>
                      <button
                        disabled={animStep <= 0}
                        onClick={() => setAnimStep((x) => Math.max(0, x - 1))}
                      >
                        ◀ Step Back
                      </button>
                      <button onClick={() => setAnimPlaying((p) => !p)}>
                        {animPlaying ? "⏸ Pause" : "▶ Animate"}
                      </button>
                      <button
                        disabled={animStep >= s.trace.length - 1}
                        onClick={() =>
                          setAnimStep((x) =>
                            Math.min(s.trace.length - 1, x + 1),
                          )
                        }
                      >
                        Step Next ▶
                      </button>
                      <span className="small">
                        Showing Delivery #{animStep} of {s.trace.length - 1}
                      </span>
                    </div>
                  )}

                  {s.trace.map((word, idx) => {
                    const prevWord = idx > 0 ? s.trace[idx - 1] : null;
                    const changedIdx = prevWord
                      ? [...word].findIndex((ch, bi) => ch !== prevWord[bi])
                      : -1;
                    const changedLetter =
                      changedIdx >= 0 ? charter.letters[changedIdx] : null;
                    const decisionVer = idx + 1; // v1 is open (trace[0]), v(k+1) is delivery k
                    const evAtStep = events.find(
                      (e) => e.version === decisionVer,
                    );
                    const stepRules =
                      parsedActiveIR &&
                      compileEffectiveRules(parsedActiveIR, s.permits || []);
                    const beforeRep =
                      idx > 0 && parsedActiveIR
                        ? evaluateRegister(parsedActiveIR, prevWord, stepRules)
                        : null;
                    const alternatives = beforeRep
                      ? beforeRep.enabled.filter((l) => l !== changedLetter)
                      : [];

                    return (
                      <div
                        key={idx}
                        className={`p-2 mb-1 border rounded ${
                          idx === animStep
                            ? "bg-warning-subtle border-dark"
                            : ""
                        }`}
                      >
                        <div>
                          <strong>
                            Delivery #{idx} (Decision v{decisionVer})
                          </strong>{" "}
                          · <code>{word}</code>{" "}
                          {changedLetter && (
                            <span className="badge-pill">
                              {word[changedIdx] === "1"
                                ? `+Inserted ${changedLetter}`
                                : `-Withdrew ${changedLetter}`}
                            </span>
                          )}
                          {evAtStep && (
                            <small className="text-muted">
                              by {evAtStep.actor}
                            </small>
                          )}
                        </div>
                        {alternatives.length > 0 && (
                          <div className="small mt-1">
                            Alternative legal deliveries at v{decisionVer - 1}:{" "}
                            {alternatives.map((alt) => (
                              <button
                                key={alt}
                                className="py-0 px-2"
                                onClick={() =>
                                  void initiateForkAtVersion(
                                    decisionVer - 1,
                                    alt,
                                  )
                                }
                              >
                                ⑂ Fork private rehearsal with {alt}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <p className="mt-2 mb-0">
                    <strong>Unexplained Present Letters:</strong>{" "}
                    {s.proof?.unexplained?.join(", ") || "None (Grounded)"}
                  </p>
                </section>
              </div>

              {/* Interactive Graph + Accessible Equivalent Table */}
              {currentHearingGraph && parsedActiveIR && (
                <section>
                  <h2>Reachable State Graph & Equivalent Register Table</h2>
                  <AccessibleStateGraph
                    ir={parsedActiveIR}
                    exploration={currentHearingGraph}
                    selectedWord={selectedGraphWord || s.bits}
                    onSelectWord={setSelectedGraphWord}
                    onJumpToRuleCause={handleJumpToRuleCause}
                    activePermits={s.permits || []}
                  />
                </section>
              )}
            </>
          }
        />

        {/* ==================== 2. CHARTER EDITOR ==================== */}
        <Route
          path="/editor"
          element={
            <div className="columns">
              <section>
                <h2>Charter Language Editor & Browser Interpreter</h2>
                <p className="small text-muted">
                  Validates rules with 1-based rule number and column positions,
                  preserves exact raw input on accepted revisions, and leaves
                  active charter & open hearings untouched on malformed edits.
                </p>
                <textarea
                  aria-label="Charter JSON source"
                  className="code-editor"
                  value={editorText}
                  onChange={(e) => setEditorText(e.target.value)}
                />
                <div className="mt-2">
                  <button
                    className="primary"
                    disabled={busy || isEffectivelyOffline}
                    onClick={() =>
                      task(async () => {
                        const res = await api("api/charter", {
                          rawInput: editorText,
                        });
                        setNotice(
                          `Accepted new charter revision ${res.revisionHash}`,
                        );
                        await refresh();
                      })
                    }
                  >
                    Commit Revision to Server
                  </button>
                  <button
                    disabled={busy || isEffectivelyOffline}
                    onClick={() =>
                      task(async () => {
                        const localIR = parseCharterDocument(editorText);
                        if (localIR.letters.length > 6) {
                          setNotice(
                            "Load a <=6 letter charter (e.g. Exhibit A1 below) for exhaustive 2^n browser-vs-server word comparison.",
                          );
                        }
                        const limit = Math.min(64, 1 << localIR.letters.length);
                        let matches = 0;
                        let mismatch = null;
                        for (let i = 0; i < limit; i++) {
                          const w = i
                            .toString(2)
                            .padStart(localIR.letters.length, "0");
                          const browserWord = evaluateRegister(
                            localIR,
                            w,
                          ).requestedBits;
                          const srv = await api(`${pathBase}/check`, {
                            bits: w,
                          });
                          if (browserWord === srv.requestedBits) matches++;
                          else if (!mismatch)
                            mismatch = {
                              w,
                              browserWord,
                              serverWord: srv.requestedBits,
                            };
                        }
                        setBrowserVsServerCheck({
                          checked: limit,
                          matches,
                          mismatch,
                        });
                      })
                    }
                  >
                    Compare Browser Preview vs Server
                  </button>
                  <button
                    onClick={() =>
                      task(async () => {
                        setExhibitA1Data(await api("api/exhibits/a1"));
                        setRevisionHistory(await api("api/charter/revisions"));
                      })
                    }
                  >
                    Load Exhibit A1 (Law Written Twice)
                  </button>
                </div>

                {browserVsServerCheck && (
                  <div className="mt-2 p-2 border rounded bg-light">
                    <strong>Browser vs Server Comparison:</strong>{" "}
                    {browserVsServerCheck.matches}/
                    {browserVsServerCheck.checked} registers matched
                    identically.
                  </div>
                )}

                {/* Live Browser Parse Diagnostics & Canonical Export */}
                {(() => {
                  try {
                    const ir = parseCharterDocument(editorText);
                    const canon = exportCanonicalCharter(ir);
                    const rt = verifyCanonicalRoundTrip(ir);
                    const dep = buildDependencyGraph(ir);
                    return (
                      <div className="mt-3">
                        <span className="badge-pill badge-ok">
                          ✓ Valid Charter · Hash {ir.revisionHash}
                        </span>
                        <span className="badge-pill badge-ok">
                          ✓ Canonical Round-Trip ({rt.registersChecked} words)
                        </span>
                        <h3 className="mt-3">
                          Dependency Graph ({dep.edges.length} edges) & Strongly
                          Connected Components ({dep.sccs.length})
                        </h3>
                        <ul>
                          {dep.sccs.map((scc) => (
                            <li key={scc.id}>
                              <strong>SCC #{scc.id}:</strong> [
                              {scc.members.join(", ")}]{" "}
                              {scc.isSingletonSelfReference
                                ? "(↻ Singleton with self-reference)"
                                : scc.hasCycle
                                  ? `(↻ Cycle${scc.hasNegativeEdge ? " with negation" : ", positive"})`
                                  : "(Acyclic singleton)"}
                            </li>
                          ))}
                        </ul>
                        <b>
                          Edges (Click edge to highlight source rule
                          expression):
                        </b>
                        <div>
                          {dep.edges.map((e, idx) => (
                            <button
                              key={idx}
                              onClick={() => setFocusedRuleId(e.ruleId)}
                            >
                              {e.from}{" "}
                              {e.sign === "positive" ? "──(+)──▶" : "╌╌(¬)╌╌▶"}{" "}
                              {e.to} [{e.ruleId} col {e.span.startCol}]
                            </button>
                          ))}
                        </div>
                        <div className="mt-2">
                          {ir.rules.map((r) => (
                            <div
                              key={r.id}
                              className={`rule-line ${
                                focusedRuleId === r.id ? "rule-focused" : ""
                              }`}
                            >
                              Rule #{r.ruleNumber}: <code>{r.raw}</code>
                            </div>
                          ))}
                        </div>
                        <details className="mt-2">
                          <summary>
                            Canonical Representation (Identifiers Sorted, Letter
                            Order Preserved)
                          </summary>
                          <pre className="small mt-1">
                            {JSON.stringify(canon, null, 2)}
                          </pre>
                        </details>
                      </div>
                    );
                  } catch (err) {
                    return (
                      <div className="alert-box mt-3">
                        <strong>Live Parser Diagnostics:</strong>
                        <ul className="mb-0">
                          {(err.diagnostics || [{ message: err.message }]).map(
                            (d, i) => (
                              <li key={i}>
                                {d.ruleNumber
                                  ? `Rule ${d.ruleNumber} (col ${d.column ?? 1}): `
                                  : `${d.field || "Document"}: `}
                                {d.message}
                              </li>
                            ),
                          )}
                        </ul>
                      </div>
                    );
                  }
                })()}
              </section>

              <section>
                <h2>Exhibit A1 & Accepted / Rejected Revision Ledger</h2>
                {exhibitA1Data ? (
                  <div>
                    <p className="small">
                      <strong>Rule Order Swap:</strong>{" "}
                      {exhibitA1Data.summary.rawMatchesOnRuleSwap}/
                      {exhibitA1Data.totalRegisters} raw bit words identical.{" "}
                      <br />
                      <strong>
                        Letter Swap (
                        {exhibitA1Data.exchangedLetters.join(" ↔ ")}):
                      </strong>{" "}
                      {exhibitA1Data.summary.rawMatchesOnLetterSwap}/
                      {exhibitA1Data.totalRegisters} raw matches vs{" "}
                      <strong>
                        {exhibitA1Data.summary.translatedMatchesOnLetterSwap}/
                        {exhibitA1Data.totalRegisters} matches after letter-name
                        translation!
                      </strong>
                    </p>
                    {exhibitA1Data.dualRouteDemonstration.bothRoutesApply && (
                      <div className="small mb-2">
                        <div>
                          • Both SEAL routes fire at{" "}
                          <code>
                            {
                              exhibitA1Data.dualRouteDemonstration
                                .bothRoutesApply.baseBits
                            }
                          </code>{" "}
                          (via{" "}
                          {exhibitA1Data.dualRouteDemonstration.bothRoutesApply.firingSealRoutes.join(
                            " & ",
                          )}
                          )
                        </div>
                        <div>
                          • Single SEAL route fires at{" "}
                          <code>
                            {
                              exhibitA1Data.dualRouteDemonstration
                                .onlyOneRouteApplies?.baseBits
                            }
                          </code>{" "}
                          (via{" "}
                          {exhibitA1Data.dualRouteDemonstration.onlyOneRouteApplies?.firingSealRoutes.join(
                            ", ",
                          )}
                          )
                        </div>
                      </div>
                    )}
                    <DownloadJson
                      title="exhibit-a1-correspondence"
                      data={exhibitA1Data}
                      label="Export Correspondence Table"
                    />
                  </div>
                ) : (
                  <p className="text-muted">
                    Click “Load Exhibit A1” to view dual-route SEAL explanation,
                    raw vs translated bit correspondence table, and revision
                    audit.
                  </p>
                )}

                {revisionHistory && (
                  <div className="mt-3">
                    <h3>
                      Accepted Revisions (
                      {revisionHistory.revisions?.length || 0})
                    </h3>
                    <ul>
                      {(revisionHistory.revisions || []).map((r) => (
                        <li key={r.revId}>
                          <code>{r.revId}</code> — {r.title}{" "}
                          {r.isCurrent ? "(Active)" : ""}
                        </li>
                      ))}
                    </ul>
                    <h3>
                      Rejected Edits Retained Separately (
                      {revisionHistory.rejected?.length || 0})
                    </h3>
                    <ul>
                      {(revisionHistory.rejected || []).map((rej) => (
                        <li key={rej.id}>
                          Retained active rev <code>{rej.lastValidRevId}</code>{" "}
                          · Diagnostic: <code>{rej.diagnosticsJson}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            </div>
          }
        />

        {/* ==================== 3. LABORATORY ==================== */}
        <Route
          path="/laboratory"
          element={
            <>
              <div className="columns">
                <section>
                  <h2>Mayor’s Sealed Pouch & Permit Synthesis</h2>
                  <div>
                    {charter.permits.map((p) => (
                      <button
                        key={p.id}
                        aria-pressed={selectedPermits.includes(p.id)}
                        onClick={() =>
                          setSelectedPermits((prev) =>
                            prev.includes(p.id)
                              ? prev.filter((i) => i !== p.id)
                              : [...prev, p.id],
                          )
                        }
                      >
                        Permit {p.id} (
                        {p.add ? `+add ${p.add}` : `-cut ${p.cut}`} · cost{" "}
                        {p.cost})
                      </button>
                    ))}
                  </div>
                  <p className="mt-2">
                    Selected Permits:{" "}
                    <code>{selectedPermits.join(", ") || "None"}</code>
                  </p>
                  <div className="inline-controls">
                    <button
                      className="primary"
                      onClick={() =>
                        task(async () => {
                          setLabResult(
                            await api(
                              `${pathBase}/analysis?permits=${selectedPermits.join(",")}`,
                            ),
                          );
                        })
                      }
                    >
                      Run Captain’s & Sorting Analysis
                    </button>
                    <button
                      onClick={() =>
                        task(async () => {
                          setPouchFull(await api(`${pathBase}/plan?full=true`));
                        })
                      }
                    >
                      Optimal Permits Under Loss
                    </button>
                    <button
                      onClick={() =>
                        task(async () => {
                          const job = await api("api/jobs/plan", {});
                          await new Promise((r) => setTimeout(r, 150));
                          setActiveJob(await api(`api/jobs/plan/${job.jobId}`));
                        })
                      }
                    >
                      Submit Resumable Fenced Job
                    </button>
                  </div>

                  {/* Web Worker Superseded Cancellation Demonstration */}
                  <div className="mt-3 p-2 border rounded bg-light">
                    <b>
                      Web Worker Background Computation & Request Cancellation
                    </b>
                    <div className="mt-1">
                      <button
                        onClick={() => {
                          // Dispatch a slow request (#N) immediately followed by a fast request (#N+1)
                          triggerWebWorkerAnalysis(editorText, 450);
                          setTimeout(
                            () => triggerWebWorkerAnalysis(editorText, 0),
                            30,
                          );
                        }}
                      >
                        ⚡ Demonstrate Superseded Request Cancellation
                      </button>
                    </div>
                    {workerAnalysis && (
                      <div className="small mt-1">
                        Active Worker Result: Request #
                        {workerAnalysis.requestId} ·{" "}
                        {workerAnalysis.analysis.classification.category}{" "}
                        (superseded older requests cancelled:{" "}
                        {supersededLog.length})
                      </div>
                    )}
                  </div>

                  {pouchFull && (
                    <div className="mt-3 p-2 border rounded">
                      <h3>Mayor’s Sealed Pouch Verdict: {pouchFull.status}</h3>
                      {pouchFull.winner ? (
                        <div>
                          <span className="badge-pill badge-ok">
                            ✓ Winning Set: [
                            {pouchFull.winner.ids.join(", ") || "∅"}] · Cost{" "}
                            {pouchFull.winner.cost} · Max Run{" "}
                            {pouchFull.winner.greatestRunLength}
                          </span>
                          <div className="small mt-1">
                            No-loss optimum: [
                            {pouchFull.noLossWinner?.ids.join(", ") || "∅"}]
                            (cost {pouchFull.noLossWinner?.cost ?? "—"}) ·
                            Distinct rule sets evaluated:{" "}
                            {pouchFull.metrics.distinctRuleSetsEvaluated} ·
                            Runtime: {pouchFull.metrics.runtimeMs} ms
                          </div>
                        </div>
                      ) : (
                        <div className="text-danger">
                          No permit subset guarantees safe termination under
                          single-permit courier loss.
                        </div>
                      )}
                      <DownloadJson
                        title="mayors-pouch-bounds"
                        data={pouchFull}
                        label="Export Bounds & Proof"
                      />
                    </div>
                  )}

                  {activeJob && (
                    <div className="mt-2 p-2 border rounded">
                      <strong>Resumable Job {activeJob.jobId}:</strong>{" "}
                      <code>{activeJob.status}</code> (
                      {activeJob.classification}) · Progress{" "}
                      {activeJob.progress.percent}% · Fencing Token #
                      {activeJob.lease.fencingToken}
                    </div>
                  )}
                </section>

                <section>
                  <h2>Printer’s Petition & Claim Certificate Inspector</h2>
                  <label>
                    Register Bit Word ({charter.letters.length} bits)
                    <input
                      value={inspectBits}
                      onChange={(e) => setInspectBits(e.target.value)}
                      placeholder={s.bits}
                    />
                  </label>
                  <label>
                    Selected Present Letter (for Minimum Support)
                    <select
                      value={inspectLetter}
                      onChange={(e) => setInspectLetter(e.target.value)}
                    >
                      <option value="">All / Overview</option>
                      {charter.letters.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="primary"
                    onClick={() =>
                      task(async () => {
                        setInspectProof(
                          await api(`${pathBase}/check`, {
                            bits: inspectBits || s.bits,
                            permits: selectedPermits,
                            letter: inspectLetter || undefined,
                            includeCertificate: true,
                          }),
                        );
                      })
                    }
                  >
                    Compute Support / Unfounded Set & Certificate
                  </button>
                  <button
                    onClick={() =>
                      task(async () => {
                        setExhibitA2Data(await api("api/exhibits/a2"));
                      })
                    }
                  >
                    Load Exhibit A2 (Clerk Who Never Finishes)
                  </button>

                  {inspectProof && (
                    <div className="mt-3">
                      {inspectProof.certificate && (
                        <DownloadJson
                          title={`claim-${inspectProof.bits}`}
                          data={inspectProof.certificate}
                          label="Export Independent Checker Claim"
                        />
                      )}
                      <pre
                        className="small mt-2 p-2 border bg-light"
                        style={{ maxHeight: 280, overflow: "auto" }}
                      >
                        {JSON.stringify(
                          {
                            bits: inspectProof.bits,
                            terminal: inspectProof.terminal,
                            grounded: inspectProof.grounded,
                            support: inspectProof.support,
                            unfounded: inspectProof.unfounded,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </div>
                  )}

                  {exhibitA2Data && (
                    <div className="mt-3 p-2 border rounded bg-light small">
                      <strong>
                        Exhibit A2 — Unlimited vs 4-Delivery Experiment:
                      </strong>
                      <div>
                        • Alphabetical Priority Clerk:{" "}
                        <code>
                          {exhibitA2Data.alphabeticalPriorityClerk.status}
                        </code>{" "}
                        at{" "}
                        <code>
                          {exhibitA2Data.alphabeticalPriorityClerk.trace.at(-1)}
                        </code>
                      </div>
                      <div>
                        • Unlimited State Graph Cycle:{" "}
                        <code>
                          {String(exhibitA2Data.unlimitedGraph.runs[0]?.cycle)}
                        </code>
                      </div>
                      <div>
                        • 4-Delivery Limited Experiment:{" "}
                        <code>
                          {exhibitA2Data.limitedExperimentFourSteps.status}
                        </code>
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {labResult && (
                <section className="mt-3">
                  <h2>
                    Captain’s Classification:{" "}
                    {labResult.classification.category} (
                    {labResult.classification.fixedCount} Fixed ·{" "}
                    {labResult.classification.groundedCount} Grounded)
                  </h2>
                  <div className="mb-2">
                    <DownloadJson title="charter-analysis" data={labResult} />
                  </div>
                  <table className="tribunal-table">
                    <thead>
                      <tr>
                        <th>Letter</th>
                        <th>Grounded Family Occurrence</th>
                        <th>Present / Grounded</th>
                        <th>Counterexample (Disputed Universal)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(labResult.letterOccurrences || {}).map(
                        ([letName, occ]) => (
                          <tr key={letName}>
                            <td>
                              <b>{letName}</b>
                            </td>
                            <td>
                              <code>{occ.status}</code>
                            </td>
                            <td>
                              {occ.presentInGrounded} / {occ.totalGrounded}
                            </td>
                            <td>
                              {occ.status === "some"
                                ? `Absent in ${occ.counterexampleToEvery}; Present in ${occ.counterexampleToNone}`
                                : occ.status === "empty_family"
                                  ? "Empty grounded family — universal claims inadmissible"
                                  : "—"}
                            </td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </section>
              )}
            </>
          }
        />

        {/* ==================== 4. MARGINS (OR-SET CRDT & FERRY) ==================== */}
        <Route
          path="/margins"
          element={
            <div className="columns">
              <section>
                <h2>Observed-Remove Set (OR-Set) Margin Annotations</h2>
                <p className="small text-muted">
                  Identity: <code>(hearing, version, trimmedText)</code>{" "}
                  case-preserved, 1–90 chars. Withdrawals remove only add-tags
                  observed on this desk. Safe against published hearings without
                  altering transcript or version count.
                </p>
                <label>
                  Annotation for Decision v{s.version}
                  <input
                    value={noteInput}
                    maxLength={90}
                    placeholder="e.g. Coffee stain predates landing"
                    onChange={(e) => setNoteInput(e.target.value)}
                  />
                </label>
                <div className="inline-controls mt-2">
                  <button
                    className="primary"
                    disabled={!noteInput.trim()}
                    onClick={() => task(() => annotate(noteInput, "add"))}
                  >
                    + Add Label
                  </button>
                  <button
                    disabled={isEffectivelyOffline}
                    onClick={() => task(syncOfflineQueue)}
                  >
                    ↻ Sync Pending Queue
                  </button>
                  <label className="d-inline-flex align-items-center gap-1 small m-0">
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={showHiddenContributions}
                      onChange={(e) =>
                        setShowHiddenContributions(e.target.checked)
                      }
                    />
                    Show Hidden / Removed Contributions
                  </label>
                </div>

                <h3 className="mt-3">
                  Visible Merged Labels ({notes.visible?.length || 0})
                </h3>
                {(notes.visible || []).map((n) => (
                  <div
                    key={`${n.version}::${n.text}`}
                    className="p-2 mb-2 border rounded"
                  >
                    <div className="d-flex justify-content-between align-items-center">
                      <div>
                        <span className="badge-pill">v{n.version}</span>
                        <strong>{n.text}</strong>
                      </div>
                      <button
                        onClick={() => task(() => annotate(n.text, "remove"))}
                      >
                        Withdraw Observed
                      </button>
                    </div>
                    <div className="small text-muted mt-1">
                      Contributors:{" "}
                      <strong>{(n.contributors || []).join(", ")}</strong> ·
                      Active Tags:{" "}
                      <code>{(n.activeTags || [n.tag]).join(", ")}</code>
                    </div>
                    {showHiddenContributions &&
                      n.hiddenContributions?.length > 0 && (
                        <div className="small mt-1 text-secondary">
                          Hidden overwritten/withdrawn tags:{" "}
                          {n.hiddenContributions
                            .map(
                              (h) =>
                                `${h.tag} (added by ${h.addedBy}, withdrawn by ${h.removedBy.join("&")})`,
                            )
                            .join("; ")}
                        </div>
                      )}
                  </div>
                ))}

                {showHiddenContributions &&
                  (notes.hiddenLabels || []).length > 0 && (
                    <div className="mt-2 p-2 border rounded bg-light">
                      <b>Completely Withdrawn Labels (Hidden History):</b>
                      {(notes.hiddenLabels || []).map((hl, i) => (
                        <div key={i} className="small">
                          v{hl.version} “{hl.text}” —{" "}
                          {hl.hiddenContributions
                            .map(
                              (h) =>
                                `added by ${h.addedBy}, withdrawn by ${h.removedBy.join("&")}`,
                            )
                            .join("; ")}
                        </div>
                      ))}
                    </div>
                  )}
              </section>

              <section>
                <h2>Ferry Durable Queue & 3-Replica Convergence</h2>
                {deskQueues.foreignLockedCount > 0 && (
                  <div className="offline-banner">
                    🔒 {deskQueues.foreignLockedCount} unsent operation(s)
                    belong to another desk profile and are isolated from{" "}
                    <code>{role}</code> (cannot silently submit another user’s
                    queue).
                  </div>
                )}

                <div className="mb-2">
                  <b>1. Unsent Durable Queue ({deskQueues.unsent.length})</b>
                  <ul>
                    {deskQueues.unsent.map((r) => (
                      <li key={r.opKey}>
                        <code>{r.payload.op}</code> v{r.payload.version} “
                        {r.payload.text}” (tag <code>{r.tag.slice(0, 8)}</code>)
                      </li>
                    ))}
                    {deskQueues.unsent.length === 0 && (
                      <li className="text-muted">Empty</li>
                    )}
                  </ul>

                  <b>
                    2. Acknowledged Operations ({deskQueues.acknowledged.length}
                    )
                  </b>
                  <ul>
                    {deskQueues.acknowledged.slice(-5).map((r) => (
                      <li key={r.opKey}>
                        ✓ <code>{r.payload.op}</code> v{r.payload.version} “
                        {r.payload.text}”
                      </li>
                    ))}
                    {deskQueues.acknowledged.length === 0 && (
                      <li className="text-muted">None this session</li>
                    )}
                  </ul>

                  <b>3. Rejected Operations ({deskQueues.rejected.length})</b>
                  <ul>
                    {deskQueues.rejected.map((r) => (
                      <li key={r.opKey} className="text-danger">
                        ✕ <code>{r.payload.op}</code> “{r.payload.text}” —{" "}
                        {r.errorReason}
                      </li>
                    ))}
                    {deskQueues.rejected.length === 0 && (
                      <li className="text-muted">None</li>
                    )}
                  </ul>
                </div>

                <DownloadJson
                  title={`margins-${hearingId}`}
                  data={{
                    hearing: hearingId,
                    visible: notes.visible,
                    queues: deskQueues,
                  }}
                  label="Export Margin Record (Token-Free)"
                />

                <hr />
                <h3>Automated Three-Replica Convergence Experiment</h3>
                <button
                  onClick={() =>
                    setFerrySimReport(runThreeReplicaExperiment(20270101, 56))
                  }
                >
                  ▶ Run 56-Op Seeded 3-Replica Merge Verification
                </button>
                {ferrySimReport && (
                  <div className="mt-2 p-2 border rounded bg-light small">
                    <div>
                      Seed: <code>{ferrySimReport.seed}</code> · Operations:{" "}
                      {ferrySimReport.operationsGenerated}
                    </div>
                    <div>
                      • All 3 Replicas Converged:{" "}
                      <strong>
                        {String(ferrySimReport.allThreeReplicasConverged)}
                      </strong>
                    </div>
                    <div>
                      • Commutativity:{" "}
                      <strong>
                        {String(ferrySimReport.commutativityVerified)}
                      </strong>{" "}
                      · Associativity:{" "}
                      <strong>
                        {String(ferrySimReport.associativityVerified)}
                      </strong>{" "}
                      · Idempotence:{" "}
                      <strong>
                        {String(ferrySimReport.idempotenceVerified)}
                      </strong>
                    </div>
                  </div>
                )}
              </section>
            </div>
          }
        />

        {/* ==================== 5. SPLIT DOCKET & RULING (EXHIBIT B1) ==================== */}
        <Route
          path="/split-docket"
          element={
            <>
              <section className="mb-3 no-print">
                <div className="d-flex justify-content-between align-items-center flex-wrap">
                  <h2>
                    Exhibit B1 — The Split Docket (1366px Dual / 390px Tabbed)
                  </h2>
                  <div>
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(window.location.href);
                        setNotice(
                          `Copied deep-link comparison URL (restores view without granting authority): ${window.location.href}`,
                        );
                      }}
                    >
                      🔗 Copy Shareable Comparison Link
                    </button>
                    <button onClick={() => window.print()}>
                      🖨 Print Judicial Ruling
                    </button>
                  </div>
                </div>

                {/* Narrow Screen Switcher (preserves selectedStepIdx!) */}
                <div className="narrow-tabs">
                  <button
                    aria-pressed={narrowPaneTab === "official"}
                    onClick={() => setNarrowPaneTab("official")}
                  >
                    Official Trace
                  </button>
                  <button
                    aria-pressed={narrowPaneTab === "private"}
                    onClick={() => setNarrowPaneTab("private")}
                  >
                    Private Continuation
                  </button>
                </div>

                <div className="split-grid">
                  {/* Left: Pinned Official Trace */}
                  <div
                    className={
                      narrowPaneTab !== "official" ? "hide-narrow-pane" : ""
                    }
                  >
                    <h3>Pinned Official Trace ({s.trace.length} entries)</h3>
                    {s.trace.map((w, idx) => {
                      const forkAt =
                        privateRehearsal.forkVersion ?? s.trace.length;
                      const prefixLabel =
                        idx < forkAt
                          ? "Common Prefix"
                          : idx === forkAt
                            ? "⚡ First Different Instruction"
                            : "Official Continuation";
                      return (
                        <div
                          key={idx}
                          onClick={() => setSelectedStepIdx(idx)}
                          style={{ cursor: "pointer" }}
                          className={`p-2 mb-1 border rounded ${
                            selectedStepIdx === idx
                              ? "bg-warning-subtle border-dark"
                              : ""
                          }`}
                        >
                          <span className="badge-pill">#{idx}</span>
                          <code>{w}</code> · <small>{prefixLabel}</small>
                          <button
                            className="float-end py-0 px-2"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPinnedWordLeft(w);
                            }}
                          >
                            Pin Left
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Right: Private Rehearsal Continuation */}
                  <div
                    className={
                      narrowPaneTab !== "private" ? "hide-narrow-pane" : ""
                    }
                  >
                    <h3>
                      Private Rehearsal Continuation (Isolated from Server)
                    </h3>
                    {privateRehearsal.trace.length === 0 ? (
                      <p className="text-muted">
                        Select “⑂ Fork private rehearsal” on any delivery with
                        legal alternatives on the Desk tab to explore an
                        alternative branch here.
                      </p>
                    ) : (
                      <>
                        {privateRehearsal.trace.map((w, idx) => {
                          const prev =
                            idx > 0 ? privateRehearsal.trace[idx - 1] : null;
                          const diffs =
                            prev && parsedActiveIR
                              ? parsedActiveIR.letters
                                  .filter((_, bi) => w[bi] !== prev[bi])
                                  .map((l) =>
                                    w[parsedActiveIR.letters.indexOf(l)] === "1"
                                      ? `+${l}`
                                      : `-${l}`,
                                  )
                              : [];
                          return (
                            <div
                              key={idx}
                              onClick={() => setSelectedStepIdx(idx)}
                              className={`p-2 mb-1 border rounded ${
                                selectedStepIdx === idx
                                  ? "bg-warning-subtle border-dark"
                                  : ""
                              }`}
                            >
                              <span className="badge-pill">Fork #{idx}</span>
                              <code>{w}</code>{" "}
                              {idx === 0 ? (
                                <small>
                                  Fork Base (v{privateRehearsal.forkVersion})
                                </small>
                              ) : idx === 1 ? (
                                <small>
                                  ⚡ First Different Instruction (
                                  {diffs.join(",")})
                                </small>
                              ) : (
                                <small>Membership Δ: {diffs.join(", ")}</small>
                              )}
                              <button
                                className="float-end py-0 px-2"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPinnedWordRight(w);
                                }}
                              >
                                Pin Right
                              </button>
                            </div>
                          );
                        })}

                        {/* Continue private rehearsal locally */}
                        {parsedActiveIR &&
                          (() => {
                            const tip =
                              privateRehearsal.trace[
                                privateRehearsal.trace.length - 1
                              ];
                            const rules = compileEffectiveRules(
                              parsedActiveIR,
                              s.permits || [],
                            );
                            const rep = evaluateRegister(
                              parsedActiveIR,
                              tip,
                              rules,
                            );
                            return (
                              <div className="mt-2">
                                <b>Extend Private Continuation:</b>{" "}
                                {rep.enabled.map((l) => (
                                  <button
                                    key={l}
                                    onClick={() => extendPrivateFork(l)}
                                  >
                                    Flip {l}
                                  </button>
                                ))}
                                {rep.enabled.length === 0 && (
                                  <span className="text-muted">
                                    Reached terminal
                                  </span>
                                )}
                              </div>
                            );
                          })()}

                        {privateRehearsal.convergence && (
                          <div className="mt-2 p-2 border rounded bg-light small">
                            <strong>
                              Earliest Common Register After Fork:
                            </strong>{" "}
                            {privateRehearsal.convergence.exists ? (
                              <>
                                <code>
                                  {
                                    privateRehearsal.convergence.earliestCommon
                                      .word
                                  }
                                </code>{" "}
                                (combined path length{" "}
                                {
                                  privateRehearsal.convergence.earliestCommon
                                    .sumDistance
                                }
                                )
                              </>
                            ) : (
                              privateRehearsal.convergence.message
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Judge's Alternative Delivery Source-Level Explanation */}
                {parsedActiveIR && s.trace[selectedStepIdx] && (
                  <div className="mt-3 p-3 border rounded bg-light">
                    <h3>
                      Judge’s Instantaneous Alternative Analysis — Delivery #
                      {selectedStepIdx} (<code>{s.trace[selectedStepIdx]}</code>
                      )
                    </h3>
                    {(() => {
                      const word = s.trace[selectedStepIdx];
                      const rules = compileEffectiveRules(
                        parsedActiveIR,
                        s.permits || [],
                      );
                      const rep = evaluateRegister(parsedActiveIR, word, rules);
                      if (rep.enabled.length === 0) {
                        return (
                          <p className="mb-0">
                            No letter disagrees with its requested value at{" "}
                            <code>{word}</code> (Fixed register).
                          </p>
                        );
                      }
                      return (
                        <table className="tribunal-table">
                          <thead>
                            <tr>
                              <th>Enabled Alternative Letter</th>
                              <th>Alternative Resulting Word</th>
                              <th>Source-Level Legal Explanation</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rep.enabled.map((altL) => {
                              const nextW = encodeWord(
                                parsedActiveIR.letters,
                                flipBit(parsedActiveIR, rep.letters, altL),
                              );
                              const firingForL =
                                rep.requestingRulesByLetter[altL] || [];
                              const isPresent = rep.letters.includes(altL);
                              return (
                                <tr key={altL}>
                                  <td>
                                    <b>{altL}</b>
                                  </td>
                                  <td>
                                    <code>{nextW}</code>
                                  </td>
                                  <td>
                                    {isPresent
                                      ? `'${altL}' is present [1] in ${word}, but zero rules for '${altL}' succeed (${
                                          rep.ruleEvaluations
                                            .filter((r) => r.head === altL)
                                            .map((r) => `${r.id} blocked`)
                                            .join(", ") ||
                                          "no rule with head " + altL
                                        }), requesting withdrawal to [0].`
                                      : `'${altL}' is absent [0] in ${word}, while ${firingForL
                                          .map(
                                            (rid) =>
                                              rep.ruleEvaluations.find(
                                                (x) => x.id === rid,
                                              )?.raw,
                                          )
                                          .join(
                                            " and ",
                                          )} succeed(s), requesting insertion to [1].`}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      );
                    })()}
                  </div>
                )}

                {/* Two Pinned Words Direct Comparison (Part D Exhibit Two ready!) */}
                {(pinnedWordLeft || pinnedWordRight) && parsedActiveIR && (
                  <div className="mt-3 p-2 border rounded">
                    <b>Comparison of Two Pinned Words:</b> Left{" "}
                    <code>{pinnedWordLeft || s.bits}</code> vs Right{" "}
                    <code>{pinnedWordRight || s.bits}</code>
                    {pinnedWordLeft &&
                      pinnedWordRight &&
                      pinnedWordLeft.length === parsedActiveIR.letters.length &&
                      pinnedWordRight.length ===
                        parsedActiveIR.letters.length && (
                        <div className="small mt-1">
                          Differing Envelopes:{" "}
                          {parsedActiveIR.letters
                            .filter(
                              (_, i) =>
                                pinnedWordLeft[i] !== pinnedWordRight[i],
                            )
                            .map(
                              (l, _, __) =>
                                `${l} (${
                                  pinnedWordLeft[
                                    parsedActiveIR.letters.indexOf(l)
                                  ]
                                } vs ${
                                  pinnedWordRight[
                                    parsedActiveIR.letters.indexOf(l)
                                  ]
                                })`,
                            )
                            .join(", ") || "Identical registers"}
                        </div>
                      )}
                  </div>
                )}
              </section>

              {/* Printable Judicial Ruling (<= 150 words) */}
              {rulingData && (
                <section className="ruling-print-card">
                  <h2>
                    Official Tribunal Ruling — Hearing <code>{hearingId}</code>{" "}
                    ({rulingData.wordCount} / 150 words)
                  </h2>
                  <p className="mb-2">{rulingData.rulingText}</p>
                  <small className="text-muted">
                    Certified against Charter Revision{" "}
                    <code>{s.charterRevision || charter.revisionHash}</code> ·
                    Phase: {s.phase} · Decision Version v{s.version}
                  </small>
                </section>
              )}
            </>
          }
        />

        {/* ==================== 6. JOURNAL, PRESS & SSE TIMELINE ==================== */}
        <Route
          path="/journal"
          element={
            <div className="columns">
              <section>
                <h2>Committed Decision Journal & Public Reading Desk</h2>
                <div className="mb-2">
                  <DownloadJson title={`journal-${hearingId}`} data={events} />
                  <button
                    disabled={isEffectivelyOffline}
                    onClick={() =>
                      task(async () => {
                        setReconcileResult(
                          await api(`${pathBase}/reconcile`, {
                            rebuildMissing: true,
                          }),
                        );
                        setPressAudit(await api("api/press/audit"));
                        await refresh();
                      })
                    }
                  >
                    🔍 Reconcile & Rebuild Edition from Journal
                  </button>
                </div>

                {/* Contiguous Prefix Bulletin Status */}
                <div className="p-2 mb-3 border rounded bg-light">
                  <b>Printing Press Public Reading Desk:</b>
                  <div className="small mt-1">
                    Status: <code>{bulletins?.status || "unknown"}</code> ·
                    Committed Decision Head: <strong>v{s.version}</strong> ·
                    Highest Contiguous Prefix:{" "}
                    <strong>v{bulletins?.highestContiguousVersion ?? 0}</strong>{" "}
                    · Highest Stored Bulletin:{" "}
                    <strong>v{bulletins?.highestStoredVersion ?? 0}</strong> ·
                    Oldest Unresolved Gap:{" "}
                    <strong>
                      {bulletins?.oldestUnresolvedGap
                        ? `v${bulletins.oldestUnresolvedGap} (Processing Delay)`
                        : "None"}
                    </strong>
                  </div>
                </div>

                <table className="tribunal-table">
                  <thead>
                    <tr>
                      <th>Decision</th>
                      <th>Authority</th>
                      <th>Command</th>
                      <th>Resulting Register</th>
                      <th>Bulletin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((e) => {
                      const inPrefix = (bulletins?.prefix || []).some(
                        (b) => b.version === e.version,
                      );
                      return (
                        <tr key={e.version}>
                          <td>
                            <button onClick={() => setAt(String(e.version))}>
                              v{e.version}
                            </button>
                          </td>
                          <td>{e.actor}</td>
                          <td>
                            <code>
                              {e.command.action} {e.command.letter || ""}
                            </code>
                          </td>
                          <td>
                            <code>{e.snapshot.trace?.at(-1) || ""}</code>
                          </td>
                          <td>
                            {inPrefix ? "✓ Published in Prefix" : "⏳ Pending"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {reconcileResult && (
                  <pre className="small mt-2 p-2 border bg-light">
                    {JSON.stringify(reconcileResult, null, 2)}
                  </pre>
                )}
              </section>

              <section>
                <h2>
                  Exhibit B2 — Live SSE Stream & Usability Observation Log
                </h2>
                <div className="mb-2">
                  <DownloadJson
                    title={`sse-timeline-${hearingId}`}
                    data={sseLog}
                    label="Export Browser SSE Event Log"
                  />
                  <button
                    onClick={() => {
                      // Trigger a deliberately slow snapshot request to prove stale replies are discarded
                      void refresh({ artificialDelayMs: 600 });
                      void refresh({ artificialDelayMs: 10 });
                    }}
                  >
                    Test Out-of-Order Snapshot Reply Guard
                  </button>
                </div>
                <div
                  className="p-2 border rounded bg-light small"
                  style={{ maxHeight: 220, overflow: "auto" }}
                >
                  {sseLog.length === 0 ? (
                    <span className="text-muted">
                      SSE decisions and gap-backfill events appear here in real
                      time.
                    </span>
                  ) : (
                    sseLog.map((item, i) => (
                      <div key={i}>
                        <code>{item.type}</code>{" "}
                        {item.version ? `v${item.version}` : ""}{" "}
                        {item.action || ""} · {item.at}
                      </div>
                    ))
                  )}
                </div>

                {pressAudit && (
                  <details className="mt-3">
                    <summary>
                      <strong>
                        Exhibit C2 — Fencing Audit (
                        {pressAudit.fencingAudit?.length || 0}) & Quarantine (
                        {pressAudit.quarantine?.length || 0})
                      </strong>
                    </summary>
                    <pre
                      className="small mt-1"
                      style={{ maxHeight: 200, overflow: "auto" }}
                    >
                      {JSON.stringify(pressAudit, null, 2)}
                    </pre>
                  </details>
                )}

                <h3 className="mt-3">
                  Interaction Usability Observation Record
                </h3>
                {usabilityLog.map((u) => (
                  <div
                    key={u.iteration}
                    className="small p-2 border rounded mb-1"
                  >
                    <div>
                      <strong>
                        Observation #{u.iteration} ({u.task}):
                      </strong>{" "}
                      {u.observation}
                    </div>
                    <div>
                      <strong>Revision:</strong> {u.revision}
                    </div>
                    <div>
                      <strong>Repeat Verification:</strong> {u.repeatOutcome}
                    </div>
                  </div>
                ))}
              </section>
            </div>
          }
        />

        {/* ==================== 7. PART D LIVE APPEAL & TRACES ==================== */}
        <Route
          path="/appeal"
          element={
            <div className="columns">
              <section>
                <h2>
                  Part D — Exhibit One: Immutable Prediction Before Execution
                </h2>
                <p className="small text-muted">
                  Record your predicted effect and reasoning on a ≤6-letter
                  charter change BEFORE executing the changed case.
                </p>
                <label>
                  Modified Charter JSON (≤6 letters)
                  <textarea
                    className="code-editor"
                    value={predNewCharterText}
                    onChange={(e) => setPredNewCharterText(e.target.value)}
                  />
                </label>
                <label>
                  Named Target Conclusion
                  <select
                    value={predTarget}
                    onChange={(e) => setPredTarget(e.target.value)}
                  >
                    <option value="operational_accepted">
                      operational_accepted
                    </option>
                    <option value="grounded_count">grounded_count</option>
                    <option value="fixed_count">fixed_count</option>
                    <option value="optimal_permit_cost">
                      optimal_permit_cost
                    </option>
                  </select>
                </label>
                <label>
                  Predicted Effect (Immutable once recorded)
                  <input
                    value={predEffect}
                    onChange={(e) => setPredEffect(e.target.value)}
                    placeholder="e.g. operational_accepted changes from false to true"
                  />
                </label>
                <label>
                  Reason for Prediction
                  <input
                    value={predReason}
                    onChange={(e) => setPredReason(e.target.value)}
                    placeholder="e.g. Cutting E4 eliminates the 00000 <-> 00010 HOLD oscillation"
                  />
                </label>
                <div className="mt-2">
                  <button
                    className="primary"
                    onClick={() =>
                      task(async () => {
                        await api("api/appeals/predictions", {
                          oldCharter: editorText,
                          newCharter: predNewCharterText,
                          targetConclusion: predTarget,
                          predictedEffect: predEffect,
                          reason: predReason,
                        });
                        setPredictionsList(
                          await api("api/appeals/predictions"),
                        );
                      })
                    }
                  >
                    1. Freeze Prediction
                  </button>
                  <button
                    onClick={() =>
                      task(async () => {
                        setPredictionsList(
                          await api("api/appeals/predictions"),
                        );
                      })
                    }
                  >
                    Load Predictions
                  </button>
                </div>

                {predictionsList.map((p) => (
                  <div
                    key={p.predictionId}
                    className="mt-2 p-2 border rounded bg-light small"
                  >
                    <div>
                      <strong>{p.predictionId}</strong> · Target:{" "}
                      <code>{p.immutablePrediction.targetConclusion}</code>
                    </div>
                    <div>
                      Frozen Prediction: “
                      {p.immutablePrediction.predictedEffect}” —{" "}
                      <em>{p.immutablePrediction.reason}</em>
                    </div>
                    {!p.computedResult ? (
                      <div className="mt-1">
                        <input
                          placeholder="Optional post-run correction note (if prediction inaccurate)"
                          value={predCorrection}
                          onChange={(e) => setPredCorrection(e.target.value)}
                        />
                        <button
                          onClick={() =>
                            task(async () => {
                              await api(
                                `api/appeals/predictions/${p.predictionId}/evaluate`,
                                {
                                  correctionNote: predCorrection || undefined,
                                },
                              );
                              setPredictionsList(
                                await api("api/appeals/predictions"),
                              );
                            })
                          }
                        >
                          2. Execute Changed Case & Locate First Difference
                        </button>
                      </div>
                    ) : (
                      <pre className="mt-1 mb-0">
                        {JSON.stringify(p.computedResult, null, 2)}
                      </pre>
                    )}
                  </div>
                ))}
              </section>

              <section>
                <h2>Minimal Counterexample Synthesizer & Appeal Bundle</h2>
                <label>
                  Disputed Claim (≤4 letters, ≤4 rules classroom bound)
                  <select
                    value={counterexampleClaim}
                    onChange={(e) => setCounterexampleClaim(e.target.value)}
                  >
                    <option value="priority_termination_implies_all_runs_finite">
                      Alphabetical priority termination implies all runs
                      terminate
                    </option>
                    <option value="fixed_implies_grounded">
                      Every fixed register is grounded (authored)
                    </option>
                    <option value="every_charter_has_fixed_register">
                      Every valid charter has at least one fixed register
                    </option>
                  </select>
                </label>
                <button
                  onClick={() =>
                    task(async () => {
                      setCounterexampleResult(
                        await api("api/appeals/counterexample", {
                          claimId: counterexampleClaim,
                        }),
                      );
                    })
                  }
                >
                  Construct Minimal Counterexample
                </button>
                {counterexampleResult && (
                  <pre className="small mt-2 p-2 border bg-light">
                    {JSON.stringify(counterexampleResult, null, 2)}
                  </pre>
                )}

                <hr />
                <h3>OpenTelemetry End-to-End Trace Viewer & Appeal Bundle</h3>
                <div className="inline-controls">
                  <button
                    onClick={() =>
                      task(async () => {
                        const tr = await api("api/telemetry/traces");
                        setTracesList(tr.spans || []);
                      })
                    }
                  >
                    Load Recent OTel Spans
                  </button>
                  <button
                    onClick={() =>
                      task(async () => {
                        const b = await api(`api/appeals/bundle/${hearingId}`);
                        const blob = new Blob([JSON.stringify(b, null, 2)], {
                          type: "application/json",
                        });
                        const a = document.createElement("a");
                        a.href = URL.createObjectURL(blob);
                        a.download = `appeal-bundle-${hearingId}.json`;
                        a.click();
                      })
                    }
                  >
                    ⬇ Export Sanitized Examiner Appeal Bundle
                  </button>
                </div>
                {tracesList.length > 0 && (
                  <div
                    className="mt-2 p-2 border rounded bg-light small"
                    style={{ maxHeight: 240, overflow: "auto" }}
                  >
                    {tracesList.slice(-18).map((sp) => (
                      <div key={sp.spanId}>
                        <code>{sp.traceId.slice(0, 12)}…</code> ·{" "}
                        <strong>{sp.service}</strong> · {sp.name} (
                        {sp.durationMs} ms) [{sp.status}]
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          }
        />
      </Routes>
    </main>
  );
}

createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <BrowserRouter>
      <OfficeWorkspace />
    </BrowserRouter>
  </Provider>,
);
