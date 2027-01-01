import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  register,
} from "prom-client";

let metricsInitialized = false;
if (!metricsInitialized) {
  collectDefaultMetrics();
  metricsInitialized = true;
}

export { register };

export const INSTANCE_ID = process.env.INSTANCE_ID || hostname();

export const httpLatency = new Histogram({
  name: "postmark_http_seconds",
  help: "HTTP request latency in seconds",
  labelNames: ["method", "route", "status", "replica"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});

export const cacheReadsTotal = new Counter({
  name: "postmark_cache_reads_total",
  help: "Measured read cache lookups by path and result",
  labelNames: ["scope", "result", "replica"],
});

export const decisionsTotal = new Counter({
  name: "postmark_decisions_total",
  help: "Accepted hearing decisions (excluding idempotent retries)",
  labelNames: ["action", "replica"],
});

export const retriesTotal = new Counter({
  name: "postmark_decision_retries_total",
  help: "Idempotent command receipt replays correlated to original decisions",
  labelNames: ["action", "replica"],
});

export const txLockWaitSeconds = new Histogram({
  name: "postmark_tx_lock_wait_seconds",
  help: "Database advisory/row lock acquisition wait time",
  labelNames: ["replica"],
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 3],
});

export const streamBacklogGauge = new Gauge({
  name: "postmark_stream_backlog",
  help: "Pending unacknowledged entries in dispatch stream",
});

export const oldestPendingAgeSeconds = new Gauge({
  name: "postmark_stream_oldest_pending_seconds",
  help: "Age in seconds of oldest pending stream entry or unsent outbox row",
});

export const quarantinedJobsTotal = new Counter({
  name: "postmark_quarantined_messages_total",
  help: "Malformed or retry-exhausted dispatch messages moved to quarantine",
});

export const publicationLagSeconds = new Histogram({
  name: "postmark_publication_lag_seconds",
  help: "Elapsed seconds from decision commit timestamp to durable bulletin storage",
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 15, 60],
});

export type TelemetrySpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  service: string;
  instance: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  durationMs: number;
  status: "OK" | "ERROR";
  attributes: Record<string, string | number | boolean>;
};

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|cookie|credential/i;

export function redactSensitive<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "string") {
    return obj.replace(
      /Bearer\s+[A-Za-z0-9._-]+/gi,
      "Bearer [REDACTED]",
    ) as unknown as T;
  }
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => redactSensitive(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactSensitive(v);
    }
  }
  return out as T;
}

export function newTraceId(): string {
  return randomBytes(16).toString("hex");
}

export function newSpanId(): string {
  return randomBytes(8).toString("hex");
}

export function extractTraceContext(headers: Record<string, unknown>): {
  traceId: string;
  parentSpanId?: string;
} {
  const tp =
    typeof headers["traceparent"] === "string" ? headers["traceparent"] : "";
  const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i.exec(tp.trim());
  if (m) {
    return { traceId: m[1].toLowerCase(), parentSpanId: m[2].toLowerCase() };
  }
  const xTrace =
    typeof headers["x-trace-id"] === "string"
      ? headers["x-trace-id"].trim()
      : "";
  if (/^[0-9a-f]{16,32}$/i.test(xTrace)) {
    return { traceId: xTrace.toLowerCase().padStart(32, "0") };
  }
  return { traceId: newTraceId() };
}

const MAX_SPANS = 600;
const recentSpans: TelemetrySpan[] = [];

export function recordSpan(params: {
  traceId: string;
  parentSpanId?: string;
  name: string;
  service?: string;
  startMs: number;
  endMs?: number;
  status?: "OK" | "ERROR";
  attributes?: Record<string, string | number | boolean>;
}): TelemetrySpan {
  const endMs = params.endMs ?? Date.now();
  const safeAttrs = redactSensitive(params.attributes ?? {});
  const span: TelemetrySpan = {
    traceId: params.traceId,
    spanId: newSpanId(),
    ...(params.parentSpanId ? { parentSpanId: params.parentSpanId } : {}),
    name: params.name,
    service: params.service ?? "postmark-api",
    instance: INSTANCE_ID,
    startTimeUnixNano: String(BigInt(Math.round(params.startMs)) * 1000000n),
    endTimeUnixNano: String(BigInt(Math.round(endMs)) * 1000000n),
    durationMs: Math.max(0, Number((endMs - params.startMs).toFixed(3))),
    status: params.status ?? "OK",
    attributes: safeAttrs,
  };

  recentSpans.push(span);
  if (recentSpans.length > MAX_SPANS) {
    recentSpans.splice(0, recentSpans.length - MAX_SPANS);
  }

  // Optional OTLP HTTP collector export when OTEL_EXPORTER_OTLP_ENDPOINT is configured
  const collectorUrl = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (collectorUrl) {
    void fetch(`${collectorUrl.replace(/\/$/, "")}/v1/traces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: "service.name", value: { stringValue: span.service } },
                {
                  key: "service.instance.id",
                  value: { stringValue: span.instance },
                },
              ],
            },
            scopeSpans: [{ spans: [span] }],
          },
        ],
      }),
    }).catch(() => {});
  }

  return span;
}

export function queryTraces(traceId?: string, limit = 100): TelemetrySpan[] {
  const filtered = traceId
    ? recentSpans.filter((s) => s.traceId === traceId)
    : recentSpans;
  return filtered.slice(-limit);
}
