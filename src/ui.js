import { $, $$, clampNumber, escapeAttribute, escapeHtml } from "./utils.js";
import { renderMapView } from "./map-view.js";

export function createUi({ defaultSettings, domainLabels, groupLabels }) {
  const els = {
    problem: $("#problem"),
    place: $("#place"),
    group: $("#group"),
    run: $("#run"),
    clear: $("#clear"),
    emptyState: $("#emptyState"),
    result: $("#result"),
    modelStatus: $("#modelStatus"),
    apiBaseUrl: $("#apiBaseUrl"),
    modelSelect: $("#modelSelect"),
    manualModelName: $("#manualModelName"),
    apiKey: $("#apiKey"),
    temperature: $("#temperature"),
    maxTokens: $("#maxTokens"),
    timeoutSec: $("#timeoutSec"),
    mapRadius: $("#mapRadius"),
    transportMode: $("#transportMode"),
    tagSearchMode: $("#tagSearchMode"),
    analysisMode: $("#analysisMode"),
    useWebSearch: $("#useWebSearch"),
    useMapSearch: $("#useMapSearch"),
    saveSettings: $("#saveSettings"),
    loadModels: $("#loadModels"),
    testConnection: $("#testConnection"),
    settingsMessage: $("#settingsMessage"),
    sourceBadge: $("#sourceBadge"),
    summaryTitle: $("#summaryTitle"),
    facts: $("#facts"),
    paths: $("#paths"),
    takeawayChecklist: $("#takeawayChecklist"),
    copyChecklist: $("#copyChecklist"),
    steps: $("#steps"),
    questions: $("#questions"),
    queries: $("#queries"),
    searchResults: $("#searchResults"),
    mapResults: $("#mapResults"),
    mapViewSection: $("#mapViewSection"),
    embeddedMap: $("#embeddedMap"),
    mapViewMessage: $("#mapViewMessage"),
    modelNoteSection: $("#modelNoteSection"),
    modelNote: $("#modelNote"),
    rawModelSection: $("#rawModelSection"),
    rawModelText: $("#rawModelText"),
    sessionSelect: $("#sessionSelect"),
    newSession: $("#newSession"),
    renameSession: $("#renameSession"),
    deleteSession: $("#deleteSession"),
    clearSession: $("#clearSession"),
    compressSession: $("#compressSession"),
    sessionSummary: $("#sessionSummary"),
    memoryList: $("#memoryList"),
    memoryInput: $("#memoryInput"),
    addMemory: $("#addMemory")
  };

  function bindEvents(callbacks) {
    $$(".example").forEach((button) => {
      button.addEventListener("click", () => {
        els.problem.value = button.dataset.example;
        els.problem.focus();
      });
    });
    els.run.addEventListener("click", callbacks.onRun);
    els.clear.addEventListener("click", () => {
      els.problem.value = "";
      els.result.classList.add("hidden");
      els.emptyState.classList.remove("hidden");
      els.problem.focus();
    });
    els.saveSettings.addEventListener("click", callbacks.onSaveSettings);
    els.loadModels.addEventListener("click", callbacks.onLoadModels);
    els.testConnection.addEventListener("click", callbacks.onTestConnection);
    els.copyChecklist.addEventListener("click", copyChecklist);
    els.modelSelect.addEventListener("change", callbacks.onModelSelect);
    els.sessionSelect.addEventListener("change", () => callbacks.onSelectSession(els.sessionSelect.value));
    els.newSession.addEventListener("click", callbacks.onNewSession);
    els.renameSession.addEventListener("click", callbacks.onRenameSession);
    els.deleteSession.addEventListener("click", callbacks.onDeleteSession);
    els.clearSession.addEventListener("click", callbacks.onClearSession);
    els.compressSession.addEventListener("click", callbacks.onCompressSession);
    els.sessionSummary.addEventListener("change", () => callbacks.onSummaryChange(els.sessionSummary.value.trim()));
    els.addMemory.addEventListener("click", callbacks.onAddMemory);
  }

  function getProblemInput() {
    return {
      problem: els.problem.value.trim(),
      place: els.place.value.trim(),
      selectedGroup: els.group.value
    };
  }

  function readSettings(storedSettings = {}) {
    const selectedModel = els.modelSelect?.value || storedSettings.modelName || defaultSettings.modelName;
    const manualModel = (els.manualModelName?.value || storedSettings.manualModelName || "").trim();
    return {
      apiBaseUrl: (els.apiBaseUrl?.value || storedSettings.apiBaseUrl || defaultSettings.apiBaseUrl).trim(),
      modelName: manualModel || selectedModel,
      manualModelName: manualModel,
      apiKey: (els.apiKey?.value || storedSettings.apiKey || defaultSettings.apiKey).trim(),
      temperature: clampNumber(Number(els.temperature?.value ?? storedSettings.temperature), 0, 1.5, defaultSettings.temperature),
      maxTokens: Math.round(clampNumber(Number(els.maxTokens?.value ?? storedSettings.maxTokens), 300, 4096, defaultSettings.maxTokens)),
      timeoutSec: Math.round(clampNumber(Number(els.timeoutSec?.value ?? storedSettings.timeoutSec), 30, 300, defaultSettings.timeoutSec)),
      modelCheckTimeoutSec: Number(storedSettings.modelCheckTimeoutSec ?? defaultSettings.modelCheckTimeoutSec),
      mapRadius: Math.round(clampNumber(Number(els.mapRadius?.value ?? storedSettings.mapRadius), 500, 20000, defaultSettings.mapRadius)),
      transportMode: els.transportMode?.value || storedSettings.transportMode || defaultSettings.transportMode,
      tagSearchMode: els.tagSearchMode?.value || storedSettings.tagSearchMode || defaultSettings.tagSearchMode,
      analysisMode: els.analysisMode?.value || storedSettings.analysisMode || defaultSettings.analysisMode,
      useWebSearch: els.useWebSearch ? els.useWebSearch.checked : storedSettings.useWebSearch ?? defaultSettings.useWebSearch,
      useMapSearch: els.useMapSearch ? els.useMapSearch.checked : storedSettings.useMapSearch ?? defaultSettings.useMapSearch
    };
  }

  function loadSettingsIntoForm(settings) {
    els.apiBaseUrl.value = settings.apiBaseUrl;
    populateModelSelect([settings.modelName], settings.modelName);
    els.manualModelName.value = settings.manualModelName || "";
    els.apiKey.value = settings.apiKey;
    els.temperature.value = settings.temperature;
    els.maxTokens.value = settings.maxTokens;
    els.timeoutSec.value = settings.timeoutSec;
    els.mapRadius.value = settings.mapRadius;
    els.transportMode.value = settings.transportMode;
    els.tagSearchMode.value = settings.tagSearchMode || defaultSettings.tagSearchMode;
    els.analysisMode.value = settings.analysisMode;
    els.useWebSearch.checked = settings.useWebSearch;
    els.useMapSearch.checked = settings.useMapSearch;
  }

  function populateModelSelect(models, selectedModel) {
    const uniqueModels = [...new Set(models.filter(Boolean))];
    if (selectedModel && !uniqueModels.includes(selectedModel)) uniqueModels.unshift(selectedModel);
    els.modelSelect.innerHTML = uniqueModels.map((model) => `<option value="${escapeAttribute(model)}">${escapeHtml(model)}</option>`).join("");
    els.modelSelect.value = selectedModel || uniqueModels[0] || defaultSettings.modelName;
  }

  function renderAnalysis(analysis, activeSession) {
    els.emptyState.classList.add("hidden");
    els.result.classList.remove("hidden");
    els.summaryTitle.textContent = analysis.intention;
    els.sourceBadge.textContent = analysis.source || "本地规则";
    renderFacts(analysis, activeSession);
    renderPaths(analysis.paths);
    renderTakeawayChecklist(analysis.takeawayChecklist);
    renderList(els.steps, analysis.steps);
    renderList(els.questions, analysis.missingFacts.length ? analysis.missingFacts : ["当前信息足够开始第一轮核验"]);
    renderQueries(analysis.queries);
    renderExternalResults(els.searchResults, analysis.webResults || [], "暂无联网搜索结果。");
    renderExternalResults(els.mapResults, analysis.mapResults || [], "暂无地图查找结果。");
    renderModelNote(analysis);
    renderMapView({
      section: els.mapViewSection,
      container: els.embeddedMap,
      message: els.mapViewMessage,
      results: analysis.mapResults || []
    });
  }

  function renderFacts(analysis, activeSession) {
    const facts = [
      ["对象", groupLabels[analysis.group] || analysis.group],
      ["地点", analysis.place],
      ["问题域", analysis.domains.map((domain) => domainLabels[domain] || domain).join(" / ")],
      ["标签选择", formatTagSelection(analysis.tagSelection)],
      ["直接标签", formatTagLabels(analysis.matchedTags)],
      ["关联扩展", formatTagLabels(analysis.expandedTags)],
      ["紧急度", analysis.urgency],
      ["核心目标", analysis.intention],
      ["限制条件", analysis.constraints.join(" / ")],
      ["分析来源", analysis.source || "本地规则"],
      ["会话上下文", activeSession?.summary ? "已纳入压缩摘要" : "无摘要"],
      ["输出原则", "只给可核验路径，不把生成内容当事实"]
    ];
    els.facts.innerHTML = facts
      .map(([label, value]) => `<article class="fact"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value)}</span></article>`)
      .join("");
  }

  function formatTagLabels(tags) {
    if (!Array.isArray(tags) || !tags.length) return "未记录";
    return tags
      .slice(0, 6)
      .map((tag) => {
        const sources = new Set(tag.sources || []);
        const source = sources.has("llm")
          ? sources.size > 1 ? "规则+LLM" : "LLM"
          : tag.direct === false ? "关联" : "规则";
        return `${tag.label || tag.id}[${source} ${Math.round(Number(tag.weight || 0) * 100)}%]`;
      })
      .join(" / ");
  }

  function formatTagSelection(selection) {
    if (!selection) return "纯规则";
    const labels = {
      rules: "纯规则",
      llm: "纯 LLM",
      combined: "规则 + LLM",
      "rules-fallback": "LLM 失败，规则兜底",
      "text-fallback": "文本兜底规则匹配"
    };
    const base = labels[selection.effectiveMode] || selection.effectiveMode || "纯规则";
    const reason = selection.autoReasons?.length ? `；${selection.autoReasons.join("、")}` : "";
    const summaryLabel = selection.effectiveMode === "text-fallback" ? "说明" : "LLM摘要";
    const summary = selection.llmSummary ? `；${summaryLabel}：${selection.llmSummary}` : "";
    const warning = selection.warning ? `；${selection.warning}` : "";
    return `${base}${reason}${summary}${warning}`;
  }

  function renderPaths(paths) {
    if (!paths.length) {
      els.paths.innerHTML = `<p class="muted">暂未匹配到高置信路径，建议先从 12345 政务热线建立工单。</p>`;
      return;
    }
    els.paths.innerHTML = paths
      .map((path) => {
        const score = Math.max(path.score, 24);
        return `
          <article class="path-card">
            <div class="score">
              <span>相关度 ${score}%</span>
              <div class="meter" aria-hidden="true"><span style="width: ${score}%"></span></div>
              <span>${escapeHtml(path.reasons.join("，") || "通用入口")}</span>
            </div>
            <div>
              <h3>${escapeHtml(path.name)}</h3>
              <p>${escapeHtml(path.actor)}</p>
              <p><strong>可问：</strong>${escapeHtml(path.canHelp.join("；"))}</p>
              <p><strong>核验：</strong>${escapeHtml(path.verify)}</p>
              <div class="tag-row">
                <span class="tag">主管/入口</span>
                <span class="tag warn">需核验</span>
                <span class="tag risk">${escapeHtml(path.risk)}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderTakeawayChecklist(items) {
    const checklist = normalizeChecklist(items);
    els.copyChecklist.disabled = !checklist.length;
    els.copyChecklist.textContent = "复制清单";
    els.copyChecklist.dataset.checklist = checklist.map((item) => `- [ ] ${item}`).join("\n");

    if (!checklist.length) {
      els.takeawayChecklist.innerHTML = `<p class="muted">暂无可带走清单。</p>`;
      return;
    }

    els.takeawayChecklist.innerHTML = checklist
      .map(
        (item, index) => `
          <label class="takeaway-item">
            <input type="checkbox" aria-label="完成清单第 ${index + 1} 项" />
            <span>${escapeHtml(item)}</span>
          </label>
        `
      )
      .join("");
  }

  function normalizeChecklist(items) {
    if (!Array.isArray(items)) return [];
    return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))].slice(0, 8);
  }

  async function copyChecklist() {
    const text = els.copyChecklist.dataset.checklist || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      els.copyChecklist.textContent = "已复制";
      window.setTimeout(() => (els.copyChecklist.textContent = "复制清单"), 1200);
    } catch {
      els.copyChecklist.textContent = "未复制";
      window.setTimeout(() => (els.copyChecklist.textContent = "复制清单"), 1200);
    }
  }

  function renderList(container, items) {
    container.innerHTML = items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  }

  function renderQueries(queries) {
    els.queries.innerHTML = queries
      .map((query) => `<div class="query"><code>${escapeHtml(query)}</code><button class="copy-button" type="button" data-copy="${escapeAttribute(query)}">复制</button></div>`)
      .join("");
    els.queries.querySelectorAll(".copy-button").forEach((button) => {
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(button.dataset.copy);
          button.textContent = "已复制";
          window.setTimeout(() => (button.textContent = "复制"), 1200);
        } catch {
          button.textContent = "未复制";
        }
      });
    });
  }

  function renderExternalResults(container, results, emptyText) {
    if (!results.length) {
      container.innerHTML = `<p class="muted">${escapeHtml(emptyText)}</p>`;
      return;
    }
    container.innerHTML = results
      .slice(0, 12)
      .map(
        (item) => `
          <article class="external-item">
            <a href="${escapeAttribute(item.url || "#")}" target="_blank" rel="noreferrer">${escapeHtml(item.title || item.name || "未命名线索")}</a>
            <p>${escapeHtml(item.snippet || item.address || item.source || "需要进一步核验。")}</p>
            ${item.query ? `<span class="mini-meta">${escapeHtml(item.query)}</span>` : ""}
          </article>
        `
      )
      .join("");
  }

  function renderModelNote(analysis) {
    if (analysis.modelNote) {
      els.modelNoteSection.classList.remove("hidden");
      els.modelNote.textContent = analysis.modelNote;
    } else {
      els.modelNoteSection.classList.add("hidden");
      els.modelNote.textContent = "";
    }
    const tagPlannerRaw = analysis.tagSelection?.rawModelText
      ? `【标签选择器原文】\n${analysis.tagSelection.rawModelText}`
      : "";
    const rawText = analysis.rawModelText || tagPlannerRaw;
    if (analysis.parseWarning || rawText) {
      els.rawModelSection.classList.remove("hidden");
      els.rawModelText.textContent = rawText;
    } else {
      els.rawModelSection.classList.add("hidden");
      els.rawModelText.textContent = "";
    }
  }

  function renderSessions(sessions, activeSessionId) {
    els.sessionSelect.innerHTML = sessions.map((session) => `<option value="${escapeAttribute(session.id)}">${escapeHtml(session.title)}</option>`).join("");
    els.sessionSelect.value = activeSessionId;
    const active = sessions.find((session) => session.id === activeSessionId) || sessions[0];
    els.sessionSummary.value = active?.summary || "";
  }

  function renderMemories(memories, onDelete) {
    if (!memories.length) {
      els.memoryList.innerHTML = `<p class="muted">暂无记忆。</p>`;
      return;
    }
    els.memoryList.innerHTML = memories
      .map((memory) => `<article class="memory-item"><p>${escapeHtml(memory.text)}</p><button class="delete-memory" type="button" data-id="${escapeAttribute(memory.id)}">删除</button></article>`)
      .join("");
    $$(".delete-memory").forEach((button) => button.addEventListener("click", () => onDelete(button.dataset.id)));
  }

  function setBusy(button, isBusy, text) {
    button.disabled = isBusy;
    if (button === els.run) {
      button.innerHTML = isBusy ? `<span aria-hidden="true">...</span>${text}` : `<span aria-hidden="true">⌕</span>${text}`;
    } else {
      button.textContent = text;
    }
  }

  function setStatus(text, state = "ready") {
    els.modelStatus.classList.remove("is-loading", "is-error", "is-ready");
    els.modelStatus.classList.add(`is-${state}`);
    els.modelStatus.innerHTML = `<span class="pulse" aria-hidden="true"></span>${escapeHtml(text)}`;
  }

  function setSettingsMessage(text, state = "ready") {
    els.settingsMessage.textContent = text;
    els.settingsMessage.dataset.state = state;
  }

  return {
    els,
    bindEvents,
    getProblemInput,
    readSettings,
    loadSettingsIntoForm,
    populateModelSelect,
    renderAnalysis,
    renderSessions,
    renderMemories,
    setBusy,
    setStatus,
    setSettingsMessage
  };
}
