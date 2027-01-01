/**
 * Web Worker for Heavy Charter State-Graph & Permit Synthesis Calculations (Part B — The Live Register).
 * Supports explicit request sequence IDs and cancellation of superseded requests so an older analysis
 * never overwrites a newer charter analysis.
 */
import {
  analyseCharter,
  mayorsSealedPouch,
  parseCharterDocument,
} from "../src/interpreter";

const cancelledIds = new Set();

self.onmessage = async (event) => {
  const {
    type,
    requestId,
    charterInput,
    permits = [],
    artificialDelayMs = 0,
  } = event.data || {};

  if (type === "cancel") {
    cancelledIds.add(requestId);
    self.postMessage({ type: "cancelled", requestId });
    return;
  }

  if (type === "analyse") {
    try {
      if (artificialDelayMs > 0) {
        await new Promise((r) => setTimeout(r, artificialDelayMs));
      }
      if (cancelledIds.has(requestId)) {
        cancelledIds.delete(requestId);
        return;
      }
      const ir = parseCharterDocument(charterInput);
      const analysis = analyseCharter(ir, permits);
      const pouch = mayorsSealedPouch(ir);
      if (cancelledIds.has(requestId)) {
        cancelledIds.delete(requestId);
        return;
      }
      self.postMessage({
        type: "result",
        requestId,
        analysis,
        pouch,
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        requestId,
        error: err?.message || String(err),
        diagnostics: err?.diagnostics || [],
      });
    }
  }
};
