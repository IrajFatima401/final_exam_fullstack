import { configureStore, createSlice } from "@reduxjs/toolkit";

const deskSlice = createSlice({
  name: "desk",
  initialState: {
    s: null,
    charter: null,
    events: [],
    notes: { rows: [], visible: [], hiddenLabels: [] },
    bulletins: {
      status: "no_decisions_committed",
      latestDecisionVersion: 0,
      highestStoredVersion: 0,
      highestContiguousVersion: 0,
      oldestUnresolvedGap: null,
      prefix: [],
      storedBulletins: [],
    },
    liveHeadVersion: 0,
    sseLog: [],
    isOfflineSnapshot: false,
    offlineSavedAt: null,
    latestAnalysisRequestId: 0,
    workerAnalysis: null,
    supersededLog: [],
    privateRehearsal: {
      forkVersion: null,
      baseWord: "",
      officialNextWord: "",
      deliveries: [],
      trace: [],
      convergence: null,
    },
  },
  reducers: {
    loadSnapshot(state, action) {
      const {
        s,
        charter,
        events,
        notes,
        bulletins,
        isOfflineSnapshot = false,
        offlineSavedAt = null,
      } = action.payload;
      if (s) state.s = s;
      if (charter) state.charter = charter;
      if (events) state.events = events;
      if (notes) state.notes = notes;
      if (bulletins) state.bulletins = bulletins;
      state.isOfflineSnapshot = isOfflineSnapshot;
      state.offlineSavedAt = offlineSavedAt;
      if (events && events.length > 0) {
        const maxVer = events[events.length - 1].version;
        if (maxVer > state.liveHeadVersion) state.liveHeadVersion = maxVer;
      } else if (
        s &&
        typeof s.version === "number" &&
        s.version > state.liveHeadVersion
      ) {
        state.liveHeadVersion = s.version;
      }
    },
    recordSseEvent(state, action) {
      const entry = action.payload;
      state.sseLog = [...state.sseLog.slice(-119), entry];
      if (
        typeof entry.version === "number" &&
        entry.version > state.liveHeadVersion
      ) {
        state.liveHeadVersion = entry.version;
      }
    },
    clearSseLog(state) {
      state.sseLog = [];
    },
    beginWorkerAnalysis(state, action) {
      state.latestAnalysisRequestId = action.payload;
    },
    commitWorkerAnalysis(state, action) {
      const { requestId, analysis, pouch } = action.payload;
      if (requestId < state.latestAnalysisRequestId) {
        state.supersededLog = [
          ...state.supersededLog,
          {
            droppedRequestId: requestId,
            activeRequestId: state.latestAnalysisRequestId,
            at: new Date().toISOString(),
          },
        ];
        return; // Guard: older result NEVER overwrites newer charter analysis!
      }
      state.workerAnalysis = { requestId, analysis, pouch };
    },
    recordSupersededCancel(state, action) {
      state.supersededLog = [...state.supersededLog, action.payload];
    },
    setPrivateRehearsal(state, action) {
      state.privateRehearsal = {
        ...state.privateRehearsal,
        ...action.payload,
      };
    },
    resetPrivateRehearsal(state) {
      state.privateRehearsal = {
        forkVersion: null,
        baseWord: "",
        officialNextWord: "",
        deliveries: [],
        trace: [],
        convergence: null,
      };
    },
  },
});

export const deskActions = deskSlice.actions;

export const store = configureStore({
  reducer: deskSlice.reducer,
});
