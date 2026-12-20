const http = require("http");
const fs = require("fs");
const path = require("path");
const { ResourceDatabase } = require("./backend/resource-database");

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4173);
const DEFAULT_LLM_BASE_URL = process.env.INFOBRIDGE_LLM_BASE_URL || "http://127.0.0.1:1234";
const PUBLIC_DIR = __dirname;
const PUBLIC_DIR_PREFIX = `${PUBLIC_DIR}${path.sep}`;
const LOG_DIR = path.join(PUBLIC_DIR, "logs");
const DEBUG_LOG_FILE = path.join(LOG_DIR, "infobridge-debug.jsonl");
const resourceDatabase = new ResourceDatabase({
  databasePath: path.join(PUBLIC_DIR, "data", "infobridge.sqlite"),
  resourcesPath: path.join(PUBLIC_DIR, "data", "resources.json"),
  tagsPath: path.join(PUBLIC_DIR, "data", "tags.json"),
  rulesPath: path.join(PUBLIC_DIR, "data", "tag-search-rules.json")
});

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

const server = http.createServer(async (req, res) => {
  try {
    setCommonHeaders(res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);

    if (url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true, baseUrl: DEFAULT_LLM_BASE_URL });
      return;
    }

    if (url.pathname === "/api/models" && req.method === "POST") {
      await proxyModels(req, res);
      return;
    }

    if (url.pathname === "/api/chat/completions" && req.method === "POST") {
      await proxyChatCompletion(req, res);
      return;
    }

    if (url.pathname === "/api/analysis-log" && req.method === "POST") {
      await handleAnalysisLog(req, res);
      return;
    }

    if (url.pathname === "/api/search" && req.method === "POST") {
      await handleSearch(req, res);
      return;
    }

    if (url.pathname === "/api/map-search" && req.method === "POST") {
      await handleMapSearch(req, res);
      return;
    }

    if (url.pathname === "/api/resource-search" && req.method === "POST") {
      await handleResourceSearch(req, res);
      return;
    }

    if (url.pathname === "/api/database/stats" && req.method === "GET") {
      sendJson(res, 200, resourceDatabase.getStats());
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(req, res, url.pathname);
      return;
    }

    sendJson(res, 405, { error: "Method not allowed" });
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`InfoBridge running at http://${HOST}:${PORT}`);
  console.log(`Proxy target default: ${DEFAULT_LLM_BASE_URL}`);
  const stats = resourceDatabase.getStats();
  console.log(`Resource database: ${stats.resources} resources, ${stats.tags} tags, ${stats.relations} relations`);
});

function setCommonHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
}

async function proxyModels(req, res) {
  const body = await readJson(req);
  const baseUrl = sanitizeBaseUrl(body.baseUrl || DEFAULT_LLM_BASE_URL);
  const upstreamUrl = buildModelsUrl(baseUrl);
  const response = await fetch(upstreamUrl, {
    headers: buildUpstreamHeaders(body.apiKey)
  });
  await pipeUpstreamJson(response, res);
}

async function proxyChatCompletion(req, res) {
  const body = await readJson(req);
  const baseUrl = sanitizeBaseUrl(body.baseUrl || DEFAULT_LLM_BASE_URL);
  const upstreamUrl = buildChatCompletionUrl(baseUrl);
  const requestId = createRequestId("llm");
  const startedAt = Date.now();
  const redact = (text) => body.apiKey ? text.replaceAll(body.apiKey, "[REDACTED]") : text;
  writeDebugLog("llm.proxy.request", {
    requestId,
    target: new URL(upstreamUrl).origin,
    payload: parseLogJson(redact(JSON.stringify(body.payload || {})))
  });

  try {
    const response = await fetch(upstreamUrl, {
      method: "POST",
      headers: {
        ...buildUpstreamHeaders(body.apiKey),
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body.payload || {})
    });
    await pipeUpstreamJson(response, res, (text) => {
      writeDebugLog("llm.proxy.response", {
        requestId,
        status: response.status,
        elapsedMs: Date.now() - startedAt,
        body: parseLogJson(redact(text))
      });
    });
  } catch (error) {
    writeDebugLog("llm.proxy.error", {
      requestId,
      elapsedMs: Date.now() - startedAt,
      error: redact(error.message)
    });
    throw error;
  }
}

async function handleAnalysisLog(req, res) {
  const body = await readJson(req);
  writeDebugLog(`client.${String(body.event || "unknown")}`, {
    runId: String(body.runId || ""),
    payload: sanitizeForLog(body.payload || {})
  });
  sendJson(res, 200, { ok: true, file: path.relative(PUBLIC_DIR, DEBUG_LOG_FILE) });
}

async function handleSearch(req, res) {
  const body = await readJson(req);
  const query = String(body.query || "").trim();
  const limit = Math.min(Number(body.limit || 5), 10);
  if (!query) {
    sendJson(res, 400, { error: "query is required" });
    return;
  }

  try {
    const results = await searchJina(query, limit);
    sendJson(res, 200, { query, results, source: "jina" });
  } catch (error) {
    sendJson(res, 200, {
      query,
      results: buildSearchLinks(query),
      source: "fallback-links",
      warning: error.message
    });
  }
}

async function handleMapSearch(req, res) {
  const body = await readJson(req);
  const place = String(body.place || "").trim();
  const queries = Array.isArray(body.queries) ? body.queries.map(String).filter(Boolean) : [];
  const radius = Number(body.radius || 5000);
  const limit = Math.min(Number(body.limit || 5), 10);

  if (!place || !queries.length) {
    sendJson(res, 400, { error: "place and queries are required" });
    return;
  }

  const links = queries.map((query) => buildMapLink(place, query));
  try {
    const center = await geocodeWithNominatim(place);
    const results = [];
    for (const query of queries.slice(0, 4)) {
      const pois = await searchNominatimPoi(center, place, query, radius, limit);
      results.push(...pois.map((poi) => ({ ...poi, query })));
    }
    sendJson(res, 200, { place, queries, results: results.slice(0, limit), links, source: "nominatim" });
  } catch (error) {
    sendJson(res, 200, {
      place,
      queries,
      results: [],
      links,
      source: "fallback-links",
      warning: error.message
    });
  }
}

async function handleResourceSearch(req, res) {
  const body = await readJson(req);
  const problem = String(body.problem || "").trim();
  if (!problem) {
    sendJson(res, 400, { error: "problem is required" });
    return;
  }

  const result = resourceDatabase.search({
    problem,
    place: String(body.place || "").trim(),
    selectedGroup: String(body.selectedGroup || "auto"),
    domains: Array.isArray(body.domains) ? body.domains.map(String) : [],
    limit: Number(body.limit || 6),
    tagMode: String(body.tagMode || "rules"),
    providedTags: Array.isArray(body.providedTags)
        ? body.providedTags.slice(0, 12).map((tag) => ({
            id: String(tag?.id || ""),
            confidence: Number(tag?.confidence ?? 0.7),
          reason: String(tag?.reason || ""),
          source: String(tag?.source || "")
        }))
      : []
  });
  sendJson(res, 200, result);
}

async function searchJina(query, limit) {
  const url = `https://s.jina.ai/?q=${encodeURIComponent(query)}`;
  const response = await fetchWithTimeout(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "InfoBridge/0.1"
    }
  }, 12000);
  if (!response.ok) throw new Error(`search upstream ${response.status}`);

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const data = await response.json();
    const items = Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : [];
    const parsed = items
      .map((item) => ({
        title: item.title || item.name || item.url || "搜索结果",
        url: item.url || item.link || "",
        snippet: item.content || item.description || item.snippet || "",
        source: "jina"
      }))
      .filter((item) => item.url)
      .slice(0, limit);
    if (parsed.length) return parsed;
  }

  const text = await response.text();
  return parseMarkdownSearchResults(text, limit);
}

function parseMarkdownSearchResults(text, limit) {
  const results = [];
  const linkPattern = /\[([^\]]+)]\((https?:\/\/[^)]+)\)/g;
  let match;
  while ((match = linkPattern.exec(text)) && results.length < limit) {
    results.push({
      title: match[1],
      url: match[2],
      snippet: "来自联网搜索结果，需进一步核验。",
      source: "jina"
    });
  }
  if (!results.length) throw new Error("search returned no parseable results");
  return results;
}

async function geocodeWithNominatim(place) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`;
  const response = await fetchWithTimeout(url, { headers: { "User-Agent": "InfoBridge/0.1" } }, 10000);
  if (!response.ok) throw new Error(`geocode upstream ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data) || !data[0]) throw new Error("无法定位地点");
  return { lat: Number(data[0].lat), lon: Number(data[0].lon) };
}

async function searchNominatimPoi(center, place, query, radius, limit) {
  const delta = Math.max(radius, 1000) / 111000;
  const viewbox = [
    center.lon - delta,
    center.lat + delta,
    center.lon + delta,
    center.lat - delta
  ].join(",");
  const searchText = `${place} ${query}`.trim();
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=${limit}&bounded=1&viewbox=${viewbox}&q=${encodeURIComponent(searchText)}`;
  const response = await fetchWithTimeout(url, { headers: { "User-Agent": "InfoBridge/0.1" } }, 10000);
  if (!response.ok) throw new Error(`poi upstream ${response.status}`);
  const data = await response.json();
  return (Array.isArray(data) ? data : []).map((item) => ({
    title: item.display_name?.split(",")[0] || query,
    url: `https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lon}#map=17/${item.lat}/${item.lon}`,
    lat: Number(item.lat),
    lon: Number(item.lon),
    address: item.display_name || "",
    source: "nominatim"
  }));
}

function buildSearchLinks(query) {
  return [
    {
      title: `必应搜索：${query}`,
      url: `https://www.bing.com/search?q=${encodeURIComponent(query)}`,
      snippet: "外部搜索链接，需自行打开核验。",
      source: "fallback-link"
    },
    {
      title: `百度搜索：${query}`,
      url: `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`,
      snippet: "外部搜索链接，需自行打开核验。",
      source: "fallback-link"
    }
  ];
}

function buildMapLink(place, query) {
  const keyword = `${place} ${query}`.trim();
  return {
    title: `高德地图搜索：${keyword}`,
    url: `https://uri.amap.com/search?keyword=${encodeURIComponent(keyword)}`,
    snippet: "地图外部搜索链接，需打开后核验地址、距离和营业状态。",
    source: "map-link"
  };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function buildUpstreamHeaders(apiKey) {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

async function pipeUpstreamJson(response, res, onText) {
  const text = await response.text();
  if (onText) onText(text);
  res.writeHead(response.status, {
    "Content-Type": response.headers.get("content-type") || "application/json; charset=utf-8"
  });
  res.end(text);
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

function sanitizeBaseUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https model endpoints are supported");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function serveStatic(req, res, pathname) {
  const safePathname = pathname === "/" ? "/index.html" : pathname;
  // Publish only application assets. Local logs, Git data and working files stay private.
  const asset = /^\/(?:index\.html|app\.js|styles\.css|log\.css|assets\/[\w-]+\.svg|src\/[\w-]+\.m?js|prompts\/[\w-]+\.md|config\/(?:default-settings|tag-planner)\.json|data\/(?:patterns|resources|tags)\.json)$/;
  if (!asset.test(safePathname)) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }
  const filePath = path.resolve(PUBLIC_DIR, `.${decodeURIComponent(safePathname)}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR_PREFIX)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  fs.stat(filePath, (statError, stat) => {
    if (statError || !stat.isFile()) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });

    if (req.method === "HEAD") {
      res.end();
      return;
    }

    fs.createReadStream(filePath).pipe(res);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function writeDebugLog(event, payload = {}) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const entry = {
      ts: new Date().toISOString(),
      event,
      ...sanitizeForLog(payload)
    };
    fs.appendFile(DEBUG_LOG_FILE, `${JSON.stringify(entry)}\n`, () => {});
  } catch {
    // Debug logging must never break the application path.
  }
}

function sanitizeForLog(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 8) return "[MaxDepth]";
  if (typeof value === "string") return limitLogString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 80).map((item) => sanitizeForLog(item, depth + 1));
  if (typeof value !== "object") return String(value);

  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (/apiKey|authorization|token|secret|password/i.test(key)) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = sanitizeForLog(item, depth + 1);
    }
  }
  return output;
}

function limitLogString(text) {
  const value = String(text);
  const maxLength = 20000;
  return value.length > maxLength
    ? `${value.slice(0, maxLength)}...[truncated ${value.length - maxLength} chars]`
    : value;
}

function parseLogJson(text) {
  try {
    return sanitizeForLog(JSON.parse(text));
  } catch {
    return limitLogString(text);
  }
}

function createRequestId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
