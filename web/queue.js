/**
 * Durable Offline Storage via IndexedDB (Part B — The Ferry Exercise).
 * Stores:
 *  1. 'operations': unsent, acknowledged, and rejected annotation operations scoped strictly to (actor, hearingId).
 *  2. 'snapshots': last opened hearing state, charter, journal events, and merged annotations for offline reload.
 * Never persists bearer tokens or credentials in exported records.
 */

const DB_NAME = "postmark_offline_v2";
const DB_VERSION = 2;

function openOfflineDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("pending")) {
        db.createObjectStore("pending", { keyPath: "opKey" });
      }
      if (!db.objectStoreNames.contains("snapshots")) {
        db.createObjectStore("snapshots", { keyPath: "hearingId" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(storeName, mode, fn) {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    tx.oncomplete = () => {
      db.close();
      resolve(req?.result);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Enqueues or updates an annotation operation with explicit lifecycle status:
 * status: 'unsent' | 'acknowledged' | 'rejected'
 */
export async function saveOperation(record) {
  const opKey = record.opKey || `${record.role}:${record.id}:${record.tag}`;
  const cleanRecord = {
    opKey,
    tag: record.tag,
    id: record.id,
    role: record.role,
    status: record.status || "unsent",
    errorReason: record.errorReason || null,
    updatedAt: new Date().toISOString(),
    payload: {
      tag: record.payload.tag,
      version: record.payload.version,
      text: record.payload.text,
      op: record.payload.op,
      seen: record.payload.seen || [],
    },
  };
  await withStore("pending", "readwrite", (s) => s.put(cleanRecord));
  return cleanRecord;
}

export const enqueue = (row) => saveOperation({ ...row, status: "unsent" });

export async function markOperationStatus(opKey, status, errorReason = null) {
  const all = await listAllOperations();
  const hit = all.find((x) => x.opKey === opKey || x.tag === opKey);
  if (!hit) return null;
  return saveOperation({ ...hit, status, errorReason });
}

export const remove = (opKeyOrTag) =>
  withStore("pending", "readwrite", (s) => s.delete(opKeyOrTag));

export async function listAllOperations() {
  return (await withStore("pending", "readonly", (s) => s.getAll())) || [];
}

/**
 * Scopes operations strictly to the currently authenticated actor & hearing
 * so User B cannot silently submit User A's unsent offline queue!
 */
export async function listOperationsForDesk(role, hearingId) {
  const all = await listAllOperations();
  const mine = all.filter((x) => x.role === role && x.id === hearingId);
  const otherUsersUnsent = all.filter(
    (x) => x.role !== role && x.id === hearingId && x.status === "unsent",
  );
  return {
    unsent: mine.filter((x) => x.status === "unsent"),
    acknowledged: mine.filter((x) => x.status === "acknowledged"),
    rejected: mine.filter((x) => x.status === "rejected"),
    foreignLockedCount: otherUsersUnsent.length,
  };
}

export const pending = async () =>
  (await listAllOperations()).filter((x) => x.status === "unsent");

export async function saveOfflineSnapshot(hearingId, bundle) {
  // Explicitly strip any accidental token field before persisting
  const safeBundle = {
    hearingId,
    savedAt: new Date().toISOString(),
    s: bundle.s,
    charter: bundle.charter,
    events: bundle.events,
    notes: bundle.notes,
    bulletins: bundle.bulletins,
  };
  await withStore("snapshots", "readwrite", (s) => s.put(safeBundle));
  await withStore("meta", "readwrite", (s) =>
    s.put({ key: "lastOpenedHearing", hearingId, savedAt: safeBundle.savedAt }),
  );
}

export async function loadOfflineSnapshot(hearingId) {
  return withStore("snapshots", "readonly", (s) => s.get(hearingId));
}

export async function loadLastOpenedHearingMeta() {
  return withStore("meta", "readonly", (s) => s.get("lastOpenedHearing"));
}
