import { clampNumber } from "./utils.js";
import { checklistKey, pickGuideChecklist } from "./checklist.mjs";

export async function analyzeWithModel({ problem, place, selectedGroup, fallback, settings, externalContext, session, memories, candidateResources, prompt, onRequest, signal }) {
  const messages = [
    { role: "system", content: prompt },
    {
      role: "user",
      content: JSON.stringify(
        {
          problem,
          place: place || "未填写",
          selectedGroup,
          examStage: fallback.guide?.stages.find((stage) => stage.id === fallback.stageId)?.label,
          sessionSummary: session.summary || "",
          recentTurns: session.turns.slice(-4),
          memories: memories.map((item) => item.text),
          localHeuristic: compactFallback(fallback),
          candidateResourceGraph: candidateResources,
          externalContext
        },
        null,
        2
      )
    }
  ];

  const response = await callChatCompletion(settings, messages, {
    onRequest,
    signal,
    maxTokens: settings.maxTokens,
    timeoutSec: settings.timeoutSec
  });

  const parsed = parseModelJson(response.content);
  if (fallback.guide) {
    // Only accept preparation items and search terms for an evidence-backed guide.
    const checklist = pickGuideChecklist(parsed.value?.takeawayChecklist, fallback, settings.apiKey);
    const terms = pickArray(parsed.value?.queries, [])
      .filter((term) => term.length <= 50 && !/\d{5}|https?:|www\./i.test(term))
      .slice(0, 3);
    return {
      ...fallback,
      takeawayChecklist: checklist.length ? checklist : fallback.takeawayChecklist,
      checklistSource: checklist.length ? "model" : "local",
      queries: [...new Set([...fallback.queries, ...terms])],
      webResults: externalContext.web,
      mapResults: externalContext.map,
      parseWarning: !parsed.ok,
      rawModelText: response.content
    };
  }
  if (!parsed.ok) {
    return {
      ...fallback,
      source: `大模型文本未结构化：${settings.modelName}`,
      webResults: externalContext.web,
      mapResults: externalContext.map,
      parseWarning: true,
      rawModelText: response.content,
      modelNote: `模型已经返回内容，但不是有效 JSON，所以暂时用本地规则承载结构化界面。解析错误：${parsed.error}`
    };
  }

  return normalizeModelAnalysis(parsed.value, fallback, settings, externalContext, response.content);
}

async function responseError(response, apiKey) {
  const text = await response.text().catch(() => "");
  const safe = apiKey ? text.replaceAll(apiKey, "[REDACTED]") : text;
  return new Error(`${response.status} ${response.statusText}：${safe.slice(0, 240)}`);
}

export async function callChatCompletion(settings, messages, options = {}) {
  if (!options.skipModelCheck) {
    await ensureModelReady(settings, {
      timeoutSec: options.modelCheckTimeoutSec || settings.modelCheckTimeoutSec
    });
  }
  options.signal?.throwIfAborted();
  const transport = resolveTransport(settings);
  const payload = {
    model: settings.modelName,
    messages,
    temperature: options.temperature ?? settings.temperature,
    max_tokens: options.maxTokens || settings.maxTokens,
    stream: false,
    ...(options.payloadExtras || {})
  };
  const request = transport === "proxy" ? buildProxyChatRequest(settings, payload) : buildDirectChatRequest(settings, payload);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), (options.timeoutSec || settings.timeoutSec) * 1000);

  try {
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const pending = fetch(request.url, { ...request.options, signal });
    // Only expose non-sensitive request metadata, after the model readiness check.
    options.onRequest?.({
      model: payload.model,
      limit: payload.max_tokens,
      format: payload.response_format?.type || "text",
      transport
    });
    const response = await pending;
    if (!response.ok) throw await responseError(response, settings.apiKey);
    const data = await response.json();
    const message = data?.choices?.[0]?.message || {};
    const content = String(message.content || "").trim();
    const reasoningContent = String(message.reasoning_content || "").trim();
    const effectiveContent = content || (options.allowReasoningContent ? reasoningContent : "");
    if (!effectiveContent) {
      const reasoning = reasoningContent ? ` reasoning_content 长度 ${reasoningContent.length}` : "";
      throw new Error(`模型响应没有 message.content。${reasoning}`);
    }
    return {
      content: effectiveContent,
      raw: data,
      usedReasoningContent: !content && Boolean(reasoningContent)
    };
  } catch (error) {
    if (error.name === "AbortError") throw new Error("请求超时。模型可能仍在生成，请调大 Timeout 秒，或降低 Max tokens。");
    throw normalizeFetchError(error, transport);
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function fetchModels(settings, options = {}) {
  const transport = resolveTransport(settings);
  const request = transport === "proxy" ? buildProxyModelsRequest(settings) : buildDirectModelsRequest(settings);
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    Number(options.timeoutSec ?? settings.modelCheckTimeoutSec) * 1000
  );
  try {
    const response = await fetch(request.url, { ...request.options, signal: controller.signal });
    if (!response.ok) throw await responseError(response, settings.apiKey);
    const data = await response.json();
    if (!Array.isArray(data?.data)) throw new Error("模型服务没有返回 data 数组");
    return data.data.map((model) => model.id).filter(Boolean);
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("模型在线检查超时。请确认 LM Studio 已启动并加载模型。");
    }
    throw normalizeFetchError(error, transport);
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function ensureModelReady(settings, options = {}) {
  const models = await fetchModels(settings, options);
  if (!models.includes(settings.modelName)) {
    throw new Error(`所选模型未在线或未加载：${settings.modelName}`);
  }
  return models;
}

export function parseModelJson(content) {
  const cleaned = stripThinking(content).trim();
  const direct = tryParseJson(cleaned);
  if (direct) return { ok: true, value: direct };

  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const parsed = tryParseJson(repairJson(fenced[1]));
    if (parsed) return { ok: true, value: parsed };
  }

  const balanced = extractFirstJsonValue(cleaned);
  if (balanced) {
    const parsed = tryParseJson(repairJson(balanced));
    if (parsed) return { ok: true, value: parsed };
  }

  return { ok: false, error: "没有找到可解析的 JSON 对象" };
}

function normalizeModelAnalysis(modelData, fallback, settings, externalContext, rawText) {
  const steps = pickArray(modelData.steps, fallback.steps).slice(0, 8);
  const stepKeys = new Set(steps.map(checklistKey));
  const withoutSteps = (items) => items.filter((item) => !stepKeys.has(checklistKey(item)));
  const checklist = withoutSteps(pickChecklist(modelData.takeawayChecklist ?? modelData.checklist, fallback.takeawayChecklist));
  return {
    ...fallback,
    source: `大模型：${settings.modelName}`,
    intention: pickString(modelData.intention, fallback.intention),
    group: pickGroup(modelData.group, fallback.group),
    domains: pickArray(modelData.domains, fallback.domains).slice(0, 8),
    urgency: ["低", "中", "高"].includes(modelData.urgency) ? modelData.urgency : fallback.urgency,
    constraints: pickArray(modelData.constraints, fallback.constraints).slice(0, 6),
    missingFacts: pickArray(modelData.missingFacts, fallback.missingFacts).slice(0, 6),
    paths: normalizeModelPaths(modelData.paths, fallback.paths),
    steps,
    takeawayChecklist: (checklist.length ? checklist : withoutSteps(fallback.takeawayChecklist)).slice(0, 8),
    queries: pickArray(modelData.queries, fallback.queries).slice(0, 8),
    webResults: externalContext.web,
    mapResults: externalContext.map,
    sessionSummaryUpdate: pickString(modelData.sessionSummaryUpdate, ""),
    modelNote: pickString(modelData.modelNote, "大模型输出只代表推理建议，具体地址、电话、政策和受理主体仍需用官方渠道核验。"),
    rawModelText: rawText
  };
}

function normalizeModelPaths(paths, fallbackPaths) {
  if (!Array.isArray(paths) || paths.length === 0) return fallbackPaths;
  return paths.slice(0, 5).map((path, index) => ({
    id: `llm-path-${index}`,
    name: pickString(path.name, fallbackPaths[index]?.name || "待核验资源路径"),
    actor: pickString(path.actor, fallbackPaths[index]?.actor || "模型认为该路径可能提供主管确认、转介或问题受理。"),
    canHelp: pickArray(path.canHelp, fallbackPaths[index]?.canHelp || ["确认是否归口", "询问转办路径", "记录正式答复"]).slice(0, 4),
    verify: pickString(path.verify, fallbackPaths[index]?.verify || "用官方网页、政务热线或机构电话进行二次核验。"),
    risk: pickString(path.risk, fallbackPaths[index]?.risk || "该路径仍需核验，不应把模型判断当作事实。"),
    score: clampNumber(Number(path.score), 0, 100, Math.max(74 - index * 8, 42)),
    reasons: pickArray(path.reasons, fallbackPaths[index]?.reasons || ["模型推理匹配"]).slice(0, 4)
  }));
}

function compactFallback(fallback) {
  return {
    group: fallback.group,
    domains: fallback.domains,
    urgency: fallback.urgency,
    intention: fallback.intention,
    constraints: fallback.constraints,
    missingFacts: fallback.missingFacts,
    paths: fallback.paths.map((path) => ({
      name: path.name,
      actor: path.actor,
      canHelp: path.canHelp,
      verify: path.verify,
      risk: path.risk,
      score: path.score,
      reasons: path.reasons
    })),
    steps: fallback.steps,
    takeawayChecklist: fallback.takeawayChecklist,
    queries: fallback.queries
  };
}

function resolveTransport(settings) {
  if (settings.transportMode === "direct") return "direct";
  if (settings.transportMode === "proxy") return "proxy";
  const protocol = window.location?.protocol || "";
  return protocol === "http:" || protocol === "https:" ? "proxy" : "direct";
}

function buildDirectChatRequest(settings, payload) {
  const headers = { "Content-Type": "application/json" };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
  return { url: buildChatCompletionUrl(settings.apiBaseUrl), options: { method: "POST", headers, body: JSON.stringify(payload) } };
}

function buildProxyChatRequest(settings, payload) {
  assertProxyPage();
  return {
    url: "/api/chat/completions",
    options: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseUrl: settings.apiBaseUrl, apiKey: settings.apiKey, payload })
    }
  };
}

function buildDirectModelsRequest(settings) {
  const headers = {};
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
  return { url: buildModelsUrl(settings.apiBaseUrl), options: { headers } };
}

function buildProxyModelsRequest(settings) {
  assertProxyPage();
  return {
    url: "/api/models",
    options: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseUrl: settings.apiBaseUrl, apiKey: settings.apiKey })
    }
  };
}

function assertProxyPage() {
  const protocol = window.location?.protocol || "";
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error("本地代理需要通过 http://127.0.0.1:4173 打开页面，不能从 file:// 直接打开。");
  }
}

function normalizeFetchError(error, transport) {
  if (error instanceof TypeError || /failed to fetch/i.test(error.message)) {
    if (transport === "direct") {
      return new Error("浏览器直连失败，常见原因是模型服务没有允许 CORS。请用 http://127.0.0.1:4173 打开页面，并把请求通道设为自动或本地代理。");
    }
    return new Error("本地代理请求失败。请确认 server.js 正在运行，并且 API Base URL 指向已加载模型的服务。");
  }
  return error;
}

function buildChatCompletionUrl(baseUrl) {
  const clean = baseUrl.replace(/\/+$/, "");
  if (clean.endsWith("/v1/chat/completions")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function buildModelsUrl(baseUrl) {
  const clean = baseUrl.replace(/\/+$/, "");
  if (clean.endsWith("/v1/chat/completions")) return clean.replace(/\/chat\/completions$/, "/models");
  if (clean.endsWith("/v1/models")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function stripThinking(text) {
  return String(text)
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\s*<\/think>/i, "")
    .replace(/^\s*json\s*/i, "");
}

function extractFirstJsonValue(text) {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let opener = "";
  let closer = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (start === -1) {
      if (char === "{" || char === "[") {
        start = index;
        opener = char;
        closer = char === "{" ? "}" : "]";
        depth = 1;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (char === opener) depth += 1;
    if (char === closer) depth -= 1;
    if (depth === 0) return text.slice(start, index + 1);
  }
  return "";
}

function repairJson(text) {
  return String(text).replace(/,\s*([}\]])/g, "$1").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function pickString(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function pickArray(value, fallback) {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value.map((item) => String(item).trim()).filter(Boolean);
  return cleaned.length ? cleaned : fallback;
}

function pickChecklist(value, fallback) {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        return pickString(item.text, pickString(item.item, pickString(item.label, "")));
      }
      return "";
    })
    .filter(Boolean);
  return cleaned.length ? cleaned : fallback;
}

function pickGroup(value, fallback) {
  return ["disabled", "student", "elder", "worker", "low_income", "general"].includes(value) ? value : fallback;
}
