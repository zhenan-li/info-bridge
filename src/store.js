import { createId, loadJson, safeLocalStorageGet, safeLocalStorageSet } from "./utils.js";

const storeKeys = {
  settings: "infobridge.llmSettings.v2",
  sessions: "infobridge.sessions.v1",
  activeSessionId: "infobridge.activeSessionId.v1",
  memories: "infobridge.memories.v1"
};

export function createStore(defaultSettings) {
  let sessions = loadJson(storeKeys.sessions, []);
  let memories = loadJson(storeKeys.memories, []);
  let activeSessionId = safeLocalStorageGet(storeKeys.activeSessionId);

  if (!sessions.length) {
    const session = createSession("初始会话");
    sessions = [session];
    activeSessionId = session.id;
    persistSessions();
  }
  if (!sessions.some((session) => session.id === activeSessionId)) activeSessionId = sessions[0].id;

  // Keep the key in this tab only and never reuse it for another endpoint.
  const credentialKey = "infobridge.modelCredential";
  let credential;
  try {
    credential = JSON.parse(sessionStorage.getItem(credentialKey));
  } catch { /* Private browsing may disable storage. */ }

  function getSettings() {
    const settings = { ...defaultSettings, ...loadJson(storeKeys.settings, {}) };
    if (settings.apiKey) saveSettings(settings);
    return { ...settings, apiKey: credential?.baseUrl === settings.apiBaseUrl ? credential.value : "" };
  }

  function saveSettings({ apiKey, ...settings }) {
    credential = apiKey ? { baseUrl: settings.apiBaseUrl, value: apiKey } : null;
    try {
      if (credential) sessionStorage.setItem(credentialKey, JSON.stringify(credential));
      else sessionStorage.removeItem(credentialKey);
    } catch { /* The in-memory credential still works. */ }
    safeLocalStorageSet(storeKeys.settings, JSON.stringify(settings));
  }

  function getSessions() {
    return sessions;
  }

  function getActiveSessionId() {
    return activeSessionId;
  }

  function setActiveSession(id) {
    if (sessions.some((session) => session.id === id)) {
      activeSessionId = id;
      persistSessions();
    }
  }

  function getActiveSession() {
    return sessions.find((session) => session.id === activeSessionId) || sessions[0];
  }

  function addSession(title) {
    const session = createSession(title);
    sessions.unshift(session);
    activeSessionId = session.id;
    persistSessions();
    return session;
  }

  function renameSession(id, title) {
    const session = sessions.find((item) => item.id === id);
    if (!session) return;
    session.title = title;
    session.updatedAt = new Date().toISOString();
    persistSessions();
  }

  function deleteSession(id) {
    if (sessions.length <= 1) return false;
    sessions = sessions.filter((session) => session.id !== id);
    activeSessionId = sessions[0].id;
    persistSessions();
    return true;
  }

  function clearActiveSession() {
    const session = getActiveSession();
    session.summary = "";
    session.turns = [];
    session.updatedAt = new Date().toISOString();
    persistSessions();
  }

  function updateActiveSummary(summary) {
    const session = getActiveSession();
    session.summary = summary;
    session.updatedAt = new Date().toISOString();
    persistSessions();
  }

  function saveTurn(problem, analysis) {
    const session = getActiveSession();
    session.turns.push({
      id: createId(),
      problem,
      intention: analysis.intention,
      source: analysis.source,
      topPaths: analysis.paths.slice(0, 3).map((path) => path.name),
      createdAt: new Date().toISOString()
    });
    session.turns = session.turns.slice(-12);
    session.summary = analysis.sessionSummaryUpdate || buildLocalSessionSummary(session);
    session.updatedAt = new Date().toISOString();
    persistSessions();
  }

  function buildLocalSessionSummary(session = getActiveSession()) {
    return session.turns
      .slice(-4)
      .map((turn) => `问题：${turn.problem}；目标：${turn.intention}；路径：${turn.topPaths.join("、")}`)
      .join("\n")
      .slice(0, 900);
  }

  function getMemories() {
    return memories;
  }

  function addMemory(text) {
    memories.unshift({ id: createId(), text, createdAt: new Date().toISOString() });
    persistMemories();
  }

  function deleteMemory(id) {
    memories = memories.filter((memory) => memory.id !== id);
    persistMemories();
  }

  function persistSessions() {
    safeLocalStorageSet(storeKeys.sessions, JSON.stringify(sessions));
    safeLocalStorageSet(storeKeys.activeSessionId, activeSessionId);
  }

  function persistMemories() {
    safeLocalStorageSet(storeKeys.memories, JSON.stringify(memories));
  }

  return {
    getSettings,
    saveSettings,
    getSessions,
    getActiveSessionId,
    setActiveSession,
    getActiveSession,
    addSession,
    renameSession,
    deleteSession,
    clearActiveSession,
    updateActiveSummary,
    saveTurn,
    buildLocalSessionSummary,
    getMemories,
    addMemory,
    deleteMemory
  };
}

function createSession(title) {
  return {
    id: createId(),
    title: title || "新会话",
    summary: "",
    turns: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}
