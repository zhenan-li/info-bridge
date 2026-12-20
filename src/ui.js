import { $, $$, clampNumber, escapeAttribute, escapeHtml } from "./utils.js";
import { renderMapView } from "./map-view.js";
import { formatPhone } from "./exam-guide.mjs";

export function createUi({ defaultSettings, domainLabels }) {
  const els = {
    problem: $("#problem"),
    place: $("#place"),
    group: $("#group"),
    run: $("#run"),
    runLabel: $("#runLabel"),
    clear: $("#clear"),
    problemForm: $("#problemForm"),
    result: $("#result"),
    runInfo: $("#runInfo"),
    nextTitle: $("#nextTitle"),
    guideStage: $("#guideStage"),
    guideStageLabel: $("#guideStageLabel"),
    guideRule: $("#guideRule"),
    guideActions: $("#guideActions"),
    callContact: $("#callContact"),
    copyQuestion: $("#copyQuestion"),
    otherContacts: $("#otherContacts"),
    officialSources: $("#officialSources"),
    nextStep: $("#nextStep"),
    firstContact: $("#firstContact"),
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
    paths: $("#paths"),
    takeawayChecklist: $("#takeawayChecklist"),
    copyChecklist: $("#copyChecklist"),
    checklistProgress: $("#checklistProgress"),
    laterSteps: $("#laterSteps"),
    steps: $("#steps"),
    questionsSection: $("#questionsSection"),
    questions: $("#questions"),
    queries: $("#queries"),
    searchResults: $("#searchResults"),
    mapResults: $("#mapResults"),
    mapDetails: $("#mapDetails"),
    mapViewSection: $("#mapViewSection"),
    embeddedMap: $("#embeddedMap"),
    mapViewMessage: $("#mapViewMessage"),
    modelNoteSection: $("#modelNoteSection"),
    modelNote: $("#modelNote"),
    sessionSelect: $("#sessionSelect"),
    newSession: $("#newSession"),
    renameSession: $("#renameSession"),
    deleteSession: $("#deleteSession"),
    clearSession: $("#clearSession"),
    compressSession: $("#compressSession"),
    sessionSummary: $("#sessionSummary"),
    sessionMessage: $("#sessionMessage"),
    memoryList: $("#memoryList"),
    memoryInput: $("#memoryInput"),
    addMemory: $("#addMemory")
  };
  const pages = $$("[data-page]");
  const navLinks = $$("[data-route]");
  const connection = $("#connectionState");

  function showPage() {
    const current = navLinks.find((link) => link.hash === location.hash) || navLinks[0];
    for (const link of navLinks) {
      if (link === current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    for (const page of pages) page.hidden = page.dataset.page !== current.dataset.route;
    document.title = current.textContent.trim() + " · InfoBridge";
    window.scrollTo(0, 0);
    if (current.dataset.route === "ask" && els.mapDetails.open) renderOpenMap();
  }

  function setConnection(online, model = "") {
    connection.dataset.online = String(online);
    connection.textContent = online ? "模型在线" : "模型未连接";
    connection.title = online ? model + " · 模型设置" : "检查模型设置";
  }

  let mapResults = [];

  function bindEvents(callbacks) {
    els.guideStage.addEventListener("change", () => callbacks.onGuideStage(els.guideStage.value));
    els.copyQuestion.addEventListener("click", () => copyText(els.copyQuestion, els.copyQuestion.dataset.question, "复制问法"));
    const region = $("#region");
    $("#regionForm").addEventListener("submit", (event) => {
      event.preventDefault();
      region.open = false;
      els.problem.focus();
    });
    els.place.addEventListener("input", () => {
      callbacks.onReset();
      updateLocation();
    });
    document.addEventListener("click", (event) => {
      if (!region.contains(event.target)) region.open = false;
    });
    region.addEventListener("keydown", (event) => {
      if (event.key === "Escape") region.open = false;
    });
    els.apiBaseUrl.addEventListener("input", () => {
      els.apiKey.value = "";
      setConnection(false);
    });
    els.result.addEventListener("click", (event) => {
      const button = event.target.closest("[data-source]");
      if (!button) return;
      $("#sourceDetails").open = true;
      els.officialSources.children[Number(button.dataset.source)]?.querySelector("a")?.focus();
    });
    els.problemForm.addEventListener("input", callbacks.onReset);
    window.addEventListener("hashchange", showPage);
    showPage();
    $$(".example").forEach((button) => {
      button.addEventListener("click", () => {
        callbacks.onReset();
        els.problem.value = button.querySelector(".example-query").textContent;
        if (button.dataset.place) els.place.value = button.dataset.place;
        updateLocation();
        els.group.value = "auto";
        els.problem.focus();
      });
    });
    els.problemForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!els.run.disabled) callbacks.onRun();
    });
    els.clear.addEventListener("click", () => {
      callbacks.onReset();
      els.problemForm.reset();
      els.result.classList.add("hidden");
      setStatus("");
      els.problem.focus();
    });
    els.takeawayChecklist.addEventListener("change", updateChecklistProgress);
    els.mapDetails.addEventListener("toggle", renderOpenMap);
    $("#leafletScript").addEventListener("load", renderOpenMap);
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

  function updateLocation() {
    $("#placeName").textContent = els.place.value.trim() || "办理地区";
  }

  function requestDistrict() {
    $("#region").open = true;
    setStatus("体育中考在哪个区组织？请填写学籍所在区，个别报名考生填写报名区。");
    els.place.focus();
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
    const manualModel = (els.manualModelName?.value ?? storedSettings.manualModelName ?? "").trim();
    return {
      apiBaseUrl: (els.apiBaseUrl?.value || storedSettings.apiBaseUrl || defaultSettings.apiBaseUrl).trim(),
      modelName: manualModel || selectedModel,
      manualModelName: manualModel,
      apiKey: (els.apiKey?.value ?? storedSettings.apiKey ?? defaultSettings.apiKey).trim(),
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
    els.modelSelect.innerHTML = uniqueModels.length
      ? uniqueModels.map((model) => `<option value="${escapeAttribute(model)}">${escapeHtml(model)}</option>`).join("")
      : '<option value="">未选择模型</option>';
    els.modelSelect.value = selectedModel || uniqueModels[0] || defaultSettings.modelName;
  }

  function renderAnalysis(analysis) {
    els.result.querySelectorAll("details[open]").forEach((detail) => { detail.open = false; });
    els.result.classList.remove("hidden");
    $("#casePanel").hidden = !analysis.guide;
    els.nextTitle.textContent = analysis.guide ? "体育中考项目能改吗？" : analysis.intention || "办理建议";
    const year = analysis.guide?.year || analysis.guide?.sources.find((s) => s.evidence.type === "exam")?.evidence.examYear;
    $("#topic").textContent = analysis.guide
      ? ["教育考试", "体育中考", year && year + " 年"].filter(Boolean).join("  ›  ")
      : analysis.domains.slice(0, 2).map((key) => domainLabels[key] || key).join("  ›  ");
    els.runLabel.textContent = "重新查询";
    els.guideRule.classList.toggle("hidden", !analysis.guide);
    els.guideActions.classList.toggle("hidden", !analysis.guide);
    els.guideStage.replaceChildren();
    if (analysis.guide) {
      for (const stage of analysis.guide.stages) {
        const label = stage.id === "unknown" ? "不清楚是否已正式选定" : stage.label;
        els.guideStage.add(new Option(label, stage.id));
      }
    }
    renderPlan(analysis);
    renderSources(analysis.guide?.sources || []);
    renderPaths(analysis.paths);
    els.questionsSection.classList.toggle("hidden", !analysis.missingFacts.length);
    renderList(els.questions, analysis.missingFacts);
    renderSupplement(analysis);
  }

  function renderContact(contact) {
    const line = document.createElement("div");
    line.className = "phone-line";
    const phone = document.createElement("a");
    phone.href = "tel:" + contact.value.replace(/-/g, "");
    phone.textContent = formatPhone(contact);
    const role = document.createElement("span");
    role.textContent = [contact.label, contact.year && contact.year + " 年公布", contact.hours].filter(Boolean).join(" · ");
    const source = document.createElement("a");
    source.href = contact.url;
    source.target = "_blank";
    source.rel = "noreferrer";
    source.textContent = "出处";
    source.setAttribute("aria-label", contact.label + "号码出处");
    line.append(phone, role, source);
    return line;
  }

  function reference(index) {
    return `<button class="reference" type="button" data-source="${index}" aria-label="查看依据 ${index + 1}">[${index + 1}]</button>`;
  }

  function renderCitations(analysis) {
    const { sources } = analysis.guide;
    const documents = sources.filter((s) => ["policy", "exam"].includes(s.evidence.type));
    if (!documents.length) {
      $("#citations").textContent = "本届规定待核实";
      return;
    }
    const date = documents.map((s) => s.verifiedAt).sort()[0];
    $("#citations").innerHTML = "<h2>文件依据</h2>" + documents.map((s) => `
      <article class="citation">
        ${reference(sources.indexOf(s))}
        <div><a href="${escapeAttribute(s.url)}" target="_blank" rel="noreferrer">${escapeHtml(s.title)}<svg class="icon" aria-hidden="true"><use href="assets/icons.svg#ArrowUpRight"/></svg></a>
        <span>${escapeHtml(s.publisher)}</span>
        <p>“${escapeHtml(s.evidence.extracts[0][1])}”</p></div>
      </article>`).join("") + `<div class="verified"><svg class="icon" aria-hidden="true"><use href="assets/icons.svg#CalendarCheck"/></svg>核对日期：${escapeHtml(date)}</div>`;
    els.guideRule.insertAdjacentHTML("beforeend", documents.map((s) => reference(sources.indexOf(s))).join(""));
  }

  function primaryContact({ phone, guide }) {
    const index = guide.sources.findIndex((s) => s.url === phone.url);
    const backup = guide.contacts.find((c) => c !== phone && c.type === phone.type);
    const name = phone.type === "consultation" ? "徐汇区教育局 · " + phone.label : phone.label;
    const tel = (c) => "tel:" + c.value.replace(/-/g, "");
    els.callContact.innerHTML = `
      <div class="contact-name">${escapeHtml(name)}${index >= 0 ? reference(index) : ""}</div>
      <div class="number-line"><a class="number" href="${escapeAttribute(tel(phone))}">${escapeHtml(formatPhone(phone))}</a>
        <a class="call-link primary-button" href="${escapeAttribute(tel(phone))}"><svg class="icon" aria-hidden="true"><use href="assets/icons.svg#Phone"/></svg>拨打电话</a>
      </div>
      ${phone.hours ? `<p class="muted">${escapeHtml(phone.hours)}</p>` : ""}
      ${backup ? `<p class="muted">如未接通，可改拨 <a href="${escapeAttribute(tel(backup))}">${escapeHtml(formatPhone(backup))}</a></p>` : ""}`;
  }

  function renderSources(sources) {
    els.officialSources.classList.toggle("hidden", !sources.length);
    els.officialSources.innerHTML = sources.map((source) => {
      const { validFrom, validThrough, extracts, accessNote, alternateUrl } = source.evidence;
      const dates = [source.publisher, source.publishedAt && "发布 " + source.publishedAt, "查阅 " + source.verifiedAt];
      if (validFrom && validThrough) dates.push(`适用期 ${validFrom} 至 ${validThrough}`);
      return `<article class="external-item">
        <a href="${escapeAttribute(source.url)}" target="_blank" rel="noreferrer">${escapeHtml(source.title)}</a>
        ${alternateUrl ? `<a href="${escapeAttribute(alternateUrl)}" target="_blank" rel="noreferrer">备用链接</a>` : ""}
        <p>${escapeHtml(dates.filter(Boolean).join(" · "))}</p>
        ${extracts.map(([label, quote]) => `<p><strong>${escapeHtml(label)}</strong>　${escapeHtml(quote)}</p>`).join("")}
        ${accessNote ? `<p>${escapeHtml(accessNote)}</p>` : ""}
      </article>`;
    }).join("");
  }

  function renderPlan(analysis) {
    const steps = analysis.steps.filter((step) => step.trim());
    const primary = analysis.paths[0];
    els.nextStep.textContent = steps[0] || (primary ? `先向「${primary.name}」确认是否受理。` : "先确认办理地区和当前进度，再查找受理渠道。");
    els.callContact.replaceChildren();
    els.otherContacts.replaceChildren();
    els.callContact.classList.toggle("hidden", !analysis.phone);
    els.guideRule.textContent = analysis.rule || "";
    els.copyQuestion.dataset.question = analysis.ask || "";
    if (analysis.guide) {
      els.guideStage.value = analysis.stageId;
      renderCitations(analysis);
      $("#askHeading").textContent = analysis.phone ? "电话里这样问" : "可以这样问";
      if (analysis.phone) primaryContact(analysis);
      for (const item of analysis.guide.contacts) {
        if (item !== analysis.phone) els.otherContacts.append(renderContact(item));
      }
    }
    const contact = analysis.guide ? [["问法", analysis.ask], ["目标", analysis.goal]] : primary && [
      ["联系入口", primary.name],
      ["可确认", primary.canHelp[0]]
    ];
    els.firstContact.innerHTML = contact ? contact
      .filter(([, value]) => value && !els.nextStep.textContent.includes(value))
      .map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`)
      .join("") : "";
    renderTakeawayChecklist(analysis.takeawayChecklist);
    els.laterSteps.classList.toggle("hidden", steps.length < 2);
    renderList(els.steps, steps.slice(1));
  }

  function renderSupplement(analysis) {
    renderQueries(analysis.queries);
    renderExternalResults(els.searchResults, analysis.webResults || [], "暂无联网搜索结果。");
    mapResults = analysis.mapResults || [];
    els.mapDetails.classList.toggle("hidden", !mapResults.length);
    renderExternalResults(els.mapResults, mapResults, "暂无地图查找结果。");
    renderModelNote(analysis);
  }

  function focusResult() {
    if (els.result.closest("[hidden]")) return;
    if (document.activeElement === document.body || document.activeElement === els.run) {
      els.nextTitle.focus({ preventScroll: true });
      const panel = els.nextTitle.closest(".priority");
      const rect = panel.getBoundingClientRect();
      if (rect.bottom > window.innerHeight || rect.top < 0) panel.scrollIntoView({ block: "start" });
    }
  }

  function renderOpenMap() {
    if (!els.mapDetails.open || !mapResults.length) return;
    $("#leafletStyles").media = "all";
    renderMapView({
      section: els.mapViewSection,
      container: els.embeddedMap,
      message: els.mapViewMessage,
      results: mapResults
    });
  }

  function renderPaths(paths) {
    if (!paths.length) {
      els.paths.innerHTML = `<p class="muted">暂未匹配到高置信路径，建议先从 12345 政务热线建立工单。</p>`;
      return;
    }
    els.paths.innerHTML = paths
      .map((path) => {
        return `
          <article class="path-card">
            <h3>${escapeHtml(path.name)}</h3>
            <p>${escapeHtml(path.actor)}</p>
            <details>
              <summary>可问事项与核验方式</summary>
              <ul class="question-list">${path.canHelp.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
              <p><strong>核验</strong> ${escapeHtml(path.verify)}</p>
              <p><strong>可能卡点</strong> ${escapeHtml(path.risk)}</p>
              <p><strong>匹配依据</strong> ${escapeHtml(path.reasons.join("，") || "通用入口")}</p>
            </details>
          </article>
        `;
      })
      .join("");
  }

  function renderTakeawayChecklist(items) {
    const checklist = normalizeChecklist(items);
    els.copyChecklist.disabled = !checklist.length;
    els.copyChecklist.textContent = "复制清单";
    if (!checklist.length) {
      els.takeawayChecklist.innerHTML = `<p class="muted">暂无可带走清单。</p>`;
      updateChecklistProgress();
      return;
    }

    els.takeawayChecklist.innerHTML = checklist
      .map(
        (item) => `
          <label class="takeaway-item">
            <input type="checkbox" />
            <span>${escapeHtml(item)}</span>
          </label>
        `
      )
      .join("");
    updateChecklistProgress();
  }

  function updateChecklistProgress() {
    const boxes = els.takeawayChecklist.querySelectorAll("input");
    const completed = [...boxes].filter((box) => box.checked).length;
    els.checklistProgress.textContent = boxes.length ? `已完成 ${completed}/${boxes.length}` : "";
  }

  function normalizeChecklist(items) {
    if (!Array.isArray(items)) return [];
    return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))].slice(0, 8);
  }

  function copyChecklist() {
    const text = [...els.takeawayChecklist.querySelectorAll(".takeaway-item")]
      .map((item) => `- [${item.querySelector("input").checked ? "x" : " "}] ${item.querySelector("span").textContent}`)
      .join("\n");
    return copyText(els.copyChecklist, text, "复制清单");
  }

  async function copyText(button, text, label) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      button.lastChild.textContent = "已复制";
    } catch {
      button.lastChild.textContent = "未复制";
    }
    window.setTimeout(() => (button.lastChild.textContent = label), 1200);
  }

  function renderList(container, items) {
    container.innerHTML = items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  }

  function renderQueries(queries) {
    els.queries.innerHTML = queries
      .map((query) => `<div class="query"><code>${escapeHtml(query)}</code><button class="copy-button" type="button" data-copy="${escapeAttribute(query)}">复制</button></div>`)
      .join("");
    els.queries.querySelectorAll(".copy-button").forEach((button) => {
      button.addEventListener("click", () => copyText(button, button.dataset.copy, "复制"));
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
  }

  function renderSessions(sessions, activeSessionId) {
    els.sessionSelect.innerHTML = sessions.map((session) => `<option value="${escapeAttribute(session.id)}">${escapeHtml(session.title)}</option>`).join("");
    els.sessionSelect.value = activeSessionId;
    const active = sessions.find((session) => session.id === activeSessionId) || sessions[0];
    $("#sessionName").textContent = active?.title || "会话";
    els.sessionSummary.value = active?.summary || "";
  }

  function renderMemories(memories, onDelete) {
    if (!memories.length) {
      els.memoryList.innerHTML = `<p class="muted">暂无记忆。</p>`;
      return;
    }
    els.memoryList.innerHTML = memories
      .map((memory) => `<article class="memory-item"><p>${escapeHtml(memory.text)}</p><button class="delete-memory" type="button" data-id="${escapeAttribute(memory.id)}">删除</button></article>`)
      .join("") || '<p class="muted">暂无已保存的记忆</p>';
    $$(".delete-memory").forEach((button) => button.addEventListener("click", () => onDelete(button.dataset.id)));
  }

  function setBusy(button, isBusy, text) {
    button.disabled = isBusy;
    if (button === els.run) {
      els.runLabel.textContent = isBusy ? text : els.result.classList.contains("hidden") ? "查询办理方式" : "重新查询";
      els.clear.disabled = isBusy;
      if (isBusy) {
        $("#topic").textContent = "";
        els.runInfo.classList.remove("hidden");
      }
      if (isBusy) els.result.classList.add("hidden");
    } else {
      button.textContent = text;
    }
  }

  function setStatus(text, state = "ready") {
    els.modelStatus.classList.remove("is-loading", "is-error", "is-ready");
    els.modelStatus.classList.add(`is-${state}`);
    els.modelStatus.textContent = text;
  }

  function setSettingsMessage(text, state = "ready") {
    els.settingsMessage.textContent = text;
    els.settingsMessage.dataset.state = state;
  }

  return {
    els,
    bindEvents,
    setConnection,
    getProblemInput,
    readSettings,
    loadSettingsIntoForm,
    populateModelSelect,
    renderAnalysis,
    renderPlan,
    renderSupplement,
    requestDistrict,
    focusResult,
    renderSessions,
    renderMemories,
    setBusy,
    setStatus,
    setSettingsMessage
  };
}
