export function createAnalysisLogger(input, settings, onEvent) {
  const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  function log(event, payload = {}) {
    const body = {
      runId,
      event,
      payload: sanitizeForLog(payload, settings.apiKey)
    };
    // A presentation or storage error must not block the user's request.
    try {
      onEvent?.(body);
    } catch (error) {
      console.warn("无法更新运行日志", error);
    }
    fetch("/api/analysis-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).catch(() => {});
  }

  log("analysis.start", {
    input,
    settings: summarizeSettings(settings)
  });

  function requestObserver(task) {
    return (request) => log("llm." + task + ".sent", request);
  }

  return { runId, log, requestObserver };
}

export function summarizeAnalysisForLog(analysis) {
  if (!analysis) return null;
  return {
    source: analysis.source,
    intention: analysis.intention,
    group: analysis.group,
    domains: analysis.domains,
    urgency: analysis.urgency,
    constraints: analysis.constraints,
    missingFacts: analysis.missingFacts,
    paths: (analysis.paths || []).map((path) => ({
      name: path.name,
      actor: path.actor,
      score: path.score,
      reasons: path.reasons,
      canHelp: path.canHelp,
      verify: path.verify,
      risk: path.risk
    })),
    steps: analysis.steps,
    takeawayChecklist: analysis.takeawayChecklist,
    queries: analysis.queries,
    matchedTags: analysis.matchedTags,
    expandedTags: analysis.expandedTags,
    tagSelection: analysis.tagSelection,
    modelNote: analysis.modelNote,
    parseWarning: analysis.parseWarning
  };
}

export function summarizeExternalContextForLog(context) {
  return {
    webCount: context?.web?.length || 0,
    mapCount: context?.map?.length || 0,
    errors: context?.errors || [],
    web: (context?.web || []).slice(0, 8),
    map: (context?.map || []).slice(0, 8)
  };
}

function summarizeSettings(settings) {
  return {
    apiBaseUrl: settings.apiBaseUrl,
    modelName: settings.modelName,
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
    timeoutSec: settings.timeoutSec,
    modelCheckTimeoutSec: settings.modelCheckTimeoutSec,
    transportMode: settings.transportMode,
    tagSearchMode: settings.tagSearchMode,
    analysisMode: settings.analysisMode,
    useWebSearch: settings.useWebSearch,
    useMapSearch: settings.useMapSearch
  };
}

function sanitizeForLog(value, apiKey, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 8) return "[MaxDepth]";
  if (typeof value === "string") return limitString(apiKey ? value.replaceAll(apiKey, "[REDACTED]") : value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 80).map((item) => sanitizeForLog(item, apiKey, depth + 1));
  if (typeof value !== "object") return String(value);

  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (/apiKey|authorization|token|secret|password/i.test(key)) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = sanitizeForLog(item, apiKey, depth + 1);
    }
  }
  return output;
}

function limitString(text) {
  const value = String(text);
  const maxLength = 20000;
  return value.length > maxLength
    ? `${value.slice(0, maxLength)}...[truncated ${value.length - maxLength} chars]`
    : value;
}
