import { analyzeWithModel, callChatCompletion, fetchModels } from "./src/ai.js";
import { loadAppConfig } from "./src/config.js";
import { createAnalysisLogger, summarizeAnalysisForLog, summarizeExternalContextForLog } from "./src/debug-log.js";
import { collectExternalContext, searchResourceDatabase } from "./src/external-tools.js";
import { examAdvice } from "./src/exam-guide.mjs";
import { createRulesEngine } from "./src/rules.js";
import { createStore } from "./src/store.js";
import { selectTagsWithModel } from "./src/tag-planner.mjs";
import { evaluateRuleRetrieval } from "./src/tag-planner-policy.mjs";
import { createUi } from "./src/ui.js";
import { createRunLog } from "./src/run-log.js";

let config;
let rules;
let store;
let ui;
let activeGuide;
let guideRun;
let activeInput;
let runLog;
let activeLogger;

boot();

async function boot() {
  try {
    config = await loadAppConfig();
    rules = createRulesEngine(config);
    store = createStore(config.defaultSettings);
    ui = createUi(config);
    runLog = createRunLog(config);

    ui.loadSettingsIntoForm(store.getSettings());
    ui.renderSessions(store.getSessions(), store.getActiveSessionId());
    ui.renderMemories(store.getMemories(), deleteMemory);
    bindUiEvents();
    ui.setBusy(ui.els.run, false, "查找下一步");
    ui.setStatus("");
    await refreshModels({ quiet: true });
  } catch (error) {
    console.error(error);
    document.body.innerHTML = `<main style="padding:24px;font-family:sans-serif"><h1>InfoBridge 启动失败</h1><p>${escapeError(error)}</p></main>`;
  }
}

function bindUiEvents() {
  ui.bindEvents({
    onRun: runAnalysis,
    onGuideStage: (stageId) => {
      if (!activeGuide || activeGuide.stageId === stageId) return;
      Object.assign(activeGuide, examAdvice(activeGuide.guide, stageId));
      ui.renderPlan(activeGuide);
      const stage = activeGuide.guide.stages.find((item) => item.id === stageId);
      activeLogger?.log("guide.stage", { label: stage.label, step: activeGuide.steps[0] });
      store.saveTurn(`${activeGuide.problem}（补充情况：${stage.label}）`, activeGuide);
      renderState();
      if (guideRun?.externalContext && guideRun.settings.analysisMode !== "local-only") {
        void refreshGuideChecklist(guideRun);
      }
    },
    onReset: resetAnalysis,
    onSaveSettings: () => {
      store.saveSettings(readCurrentSettings());
      ui.setSettingsMessage("设置已保存。", "ready");
    },
    onLoadModels: () => refreshModels({ quiet: false }),
    onTestConnection: testConnection,
    onModelSelect: () => {
      ui.els.manualModelName.value = "";
      store.saveSettings(readCurrentSettings());
    },
    onSelectSession: (id) => {
      resetAnalysis();
      store.setActiveSession(id);
      renderState();
    },
    onNewSession: () => {
      const name = prompt("新会话名称", "新会话");
      if (!name) return;
      resetAnalysis();
      store.addSession(name.trim());
      renderState();
    },
    onRenameSession: () => {
      const session = store.getActiveSession();
      const name = prompt("会话名称", session.title);
      if (!name) return;
      store.renameSession(session.id, name.trim());
      renderState();
    },
    onDeleteSession: () => {
      const session = store.getActiveSession();
      if (!confirm(`删除会话「${session.title}」？`)) return;
      if (store.deleteSession(session.id)) resetAnalysis();
      else alert("至少保留一个会话。");
      renderState();
    },
    onClearSession: () => {
      const session = store.getActiveSession();
      if (!confirm(`清空会话「${session.title}」的上下文？`)) return;
      resetAnalysis();
      store.clearActiveSession();
      renderState();
    },
    onCompressSession: compressActiveSession,
    onSummaryChange: (summary) => {
      store.updateActiveSummary(summary);
      renderState();
    },
    onAddMemory: () => {
      const text = ui.els.memoryInput.value.trim();
      if (!text) return;
      store.addMemory(text);
      ui.els.memoryInput.value = "";
      renderState();
    }
  });
}

function resetAnalysis() {
  if (!activeInput) return;
  cancelGuideChecklist(guideRun);
  guideRun = null;
  if (activeLogger && runLog.isRunning(activeLogger.runId)) activeLogger.log("analysis.cancelled");
  activeLogger = null;
  activeInput = null;
  activeGuide = null;
  ui.setBusy(ui.els.run, false, "查找下一步");
  ui.els.result.classList.add("hidden");
  ui.els.runInfo.classList.add("hidden");
  ui.setStatus("");
}

function cancelGuideChecklist(run) {
  const job = run?.job;
  if (!job) return;
  run.job = null;
  job.controller.abort();
  run.logger.log("guide.checklist.cancel", { id: job.id });
}

async function refreshGuideChecklist(run) {
  cancelGuideChecklist(run);
  const { guide, settings, logger, externalContext } = run;
  const job = { id: ++run.sequence, controller: new AbortController() };
  run.job = job;
  const stage = guide.guide.stages.find((item) => item.id === guide.stageId)?.label;
  const snapshot = { ...guide };
  const isCurrent = () => guideRun === run && run.job === job;
  const localSupplement = { ...snapshot, webResults: externalContext.web, mapResults: externalContext.map };
  ui.renderSupplement(localSupplement);
  ui.setChecklistStatus("正在按当前情况生成清单，先显示本地准备项。");
  logger.log("guide.checklist.start", { id: job.id, stage, model: settings.modelName });

  let result = localSupplement;
  try {
    result = await analyzeWithModel({
      problem: snapshot.problem,
      place: snapshot.place,
      selectedGroup: run.selectedGroup,
      fallback: snapshot,
      settings,
      externalContext,
      session: store.getActiveSession(),
      memories: store.getMemories(),
      candidateResources: [],
      prompt: config.prompts.guideSupplement,
      signal: job.controller.signal,
      onRequest: (meta) => logger.log("guide.checklist.sent", { id: job.id, ...meta })
    });
    if (!isCurrent()) return;
    const generated = result.checklistSource === "model";
    if (generated) {
      guide.takeawayChecklist = result.takeawayChecklist;
      ui.renderTakeawayChecklist(guide.takeawayChecklist, { keepChecks: true });
    }
    ui.renderSupplement(result);
    ui.setChecklistStatus(generated ? "已按当前情况生成" : "模型未返回可用清单，已保留本地准备项。");
    logger.log("guide.checklist.done", {
      id: job.id, generated, rawModelText: result.rawModelText,
      checklist: guide.takeawayChecklist
    });
  } catch (error) {
    if (!isCurrent()) return;
    ui.setChecklistStatus("模型暂不可用，已保留本地准备项。");
    logger.log("guide.checklist.done", { id: job.id, error: error.message });
  } finally {
    if (isCurrent()) {
      run.job = null;
      if (!run.finished) {
        run.finished = true;
        logger.log("analysis.end", {
          source: guide.source, step: guide.steps[0], checklist: guide.takeawayChecklist, queries: result.queries
        });
      }
    }
  }
}

async function runAnalysis() {
  const input = ui.getProblemInput();
  if (!input.problem) {
    ui.els.problem.focus();
    return;
  }

  resetAnalysis();
  activeInput = input;
  const settings = readCurrentSettings();
  const logger = createAnalysisLogger(input, settings, runLog.record);
  activeLogger = logger;
  store.saveSettings(settings);
  let fallback = rules.analyzeProblem(input.problem, input.place, input.selectedGroup);
  logger.log("rules.initial_analysis", summarizeAnalysisForLog(fallback));
  let externalContext = { web: [], map: [], errors: [] };

  ui.setBusy(ui.els.run, true, "分析中");
  ui.setStatus("正在查找可联系的机构…", "loading");

  try {
    const retrieval = await retrieveResources(input, fallback, settings, logger);
    if (retrieval.tagSelection?.warning) {
      externalContext.errors.push(retrieval.tagSelection.warning);
    }
    logger.log("resource.retrieval.result", {
      needsDistrict: retrieval.needsDistrict,
      strategy: retrieval.strategy,
      tagMode: retrieval.tagMode,
      matchedTags: retrieval.matchedTags,
      expandedTags: retrieval.expandedTags,
      diagnostics: retrieval.diagnostics,
      results: retrieval.results,
      tagSelection: retrieval.tagSelection
    });
    fallback = rules.applyResourceRetrieval(fallback, retrieval);
    logger.log("rules.after_resource_retrieval", summarizeAnalysisForLog(fallback));
  } catch (error) {
    externalContext.errors.push(`SQLite 标签检索失败：${error.message}`);
    logger.log("resource.retrieval.error", { error: error.message });
  }

  if (activeInput !== input) return;
  if (fallback.needsDistrict) {
    logger.log("analysis.needs_district");
    ui.setBusy(ui.els.run, false, "查找下一步");
    ui.requestDistrict();
    return;
  }

  // Let the user act on local evidence while optional tools are still in flight.
  if (fallback.guide) {
    activeGuide = fallback;
    guideRun = { guide: fallback, settings, logger, selectedGroup: input.selectedGroup, sequence: 0 };
    fallback.source = "徐汇区及上海市公开文件";
    input.place = fallback.place;
    finishAnalysis(input.problem, fallback, "");
    ui.setChecklistStatus(settings.analysisMode === "local-only" ? "本地准备项" : "正在收集线索，先显示本地准备项。");
    logger.log("guide.ready", { step: fallback.steps[0], sources: fallback.guide.sources.map((source) => source.title) });
    ui.setBusy(ui.els.run, false, "查找下一步");
  }

  function present(analysis, message = "") {
    if (activeInput !== input) return;
    if (fallback.guide) {
      ui.renderSupplement({ ...analysis, modelNote: fallback.modelNote });
      ui.setStatus("");
    } else {
      finishAnalysis(input.problem, analysis, message);
      ui.setBusy(ui.els.run, false, "查找下一步");
    }
    const displayed = fallback.guide ? fallback : analysis;
    logger.log("analysis.end", {
      source: displayed.source,
      step: displayed.steps[0],
      checklist: displayed.takeawayChecklist,
      queries: analysis.queries
    });
  }

  const searches = [settings.useWebSearch && "网页", settings.useMapSearch && input.place && "地点"].filter(Boolean);
  logger.log("external_context.start", { searches, queries: fallback.queries });
  if (searches.length) ui.setStatus(`正在查找${searches.join("和")}线索…`, "loading");

  try {
    const collected = await collectExternalContext(input.problem, input.place, fallback, settings, rules);
    externalContext = {
      ...collected,
      errors: [...externalContext.errors, ...(collected.errors || [])]
    };
    logger.log("external_context.collected", summarizeExternalContextForLog(collected));
  } catch (error) {
    externalContext.errors.push(error.message);
    logger.log("external_context.error", { error: error.message });
  }

  if (activeInput !== input) return;
  if (settings.analysisMode === "local-only") {
    const analysis = {
      ...fallback,
      source: fallback.retrievalStrategy ? "SQLite 标签检索 + 本地拆解" : "本地规则",
      webResults: externalContext.web,
      mapResults: externalContext.map,
      modelNote: fallback.modelNote || externalContext.errors.join("\n")
    };
    logger.log("analysis.final.local_only", summarizeAnalysisForLog(analysis));
    present(analysis);
    return;
  }
  if (fallback.guide) {
    guideRun.externalContext = externalContext;
    ui.setStatus("");
    await refreshGuideChecklist(guideRun);
    return;
  }

  ui.setStatus("正在整理下一步建议…", "loading");

  try {
    logger.log("llm.analysis.request_prepared", {
      modelName: settings.modelName,
      externalContext: summarizeExternalContextForLog(externalContext),
      fallback: summarizeAnalysisForLog(fallback),
      candidateResourceCount: fallback.paths.length
    });
    const analysis = await analyzeWithModel({
      onRequest: logger.requestObserver("analysis"),
      problem: input.problem,
      place: input.place,
      selectedGroup: input.selectedGroup,
      fallback,
      settings,
      externalContext,
      session: store.getActiveSession(),
      memories: store.getMemories(),
      candidateResources: fallback.paths.map((path) => ({
        name: path.name,
        actor: path.actor,
        canHelp: path.canHelp,
        verify: path.verify,
        risk: path.risk,
        score: path.score,
        reasons: path.reasons
      })),
      prompt: config.prompts.problemAgent
    });
    logger.log("llm.analysis.raw_output", {
      rawModelText: analysis.rawModelText || "",
      parseWarning: analysis.parseWarning || false
    });
    logger.log("llm.analysis.normalized_output", summarizeAnalysisForLog(analysis));
    present(analysis, analysis.parseWarning ? "已整理本地建议，可在结果中查看。" : "");
  } catch (error) {
    const analysis = {
      ...fallback,
      source: settings.analysisMode === "llm-only"
        ? "大模型请求失败"
        : fallback.retrievalStrategy
          ? "SQLite 标签检索兜底"
          : "本地规则兜底",
      webResults: externalContext.web,
      mapResults: externalContext.map,
      modelNote: `大模型请求失败：${error.message}`
    };
    logger.log("llm.analysis.error", { error: error.message });
    logger.log("analysis.final.llm_error_fallback", summarizeAnalysisForLog(analysis));
    present(analysis, "暂时无法使用模型，已整理本地建议。");
  }
}

async function retrieveResources(input, fallback, settings, logger) {
  const common = [input.problem, input.place, input.selectedGroup, fallback.domains];
  if (settings.tagSearchMode === "rules") {
    logger?.log("tag_selection.rules_only", { reason: "settings.tagSearchMode=rules" });
    const retrieval = await searchResourceDatabase(...common, { tagMode: "rules" });
    return {
      ...retrieval,
      tagSelection: {
        requestedMode: "rules",
        effectiveMode: "rules",
        usedLlm: false,
        autoReasons: []
      }
    };
  }

  if (settings.tagSearchMode === "llm") {
    ui.setStatus("正在识别问题并查找机构…", "loading");
    let plan;
    try {
      logger?.log("llm.tag_selection.request", {
        mode: "llm",
        modelName: settings.modelName,
        problem: input.problem,
        place: input.place,
        selectedGroup: input.selectedGroup
      });
      plan = await runTagPlanner(input, settings, logger);
      logger?.log("llm.tag_selection.output", {
        tags: plan.tags,
        summary: plan.summary,
        parseWarning: plan.parseWarning || null,
        rawModelText: plan.rawModelText
      });
      const retrieval = await searchResourceDatabase(...common, {
        tagMode: "llm",
        providedTags: plan.tags
      });
      return {
        ...retrieval,
        tagSelection: {
          requestedMode: "llm",
          effectiveMode: getTagSelectionEffectiveMode("llm", plan),
          usedLlm: true,
          autoReasons: [],
          llmSummary: plan.summary,
          rawModelText: plan.rawModelText,
          warning: plan.parseWarning || ""
        }
      };
    } catch (error) {
      if (plan) throw error;
      logger?.log("llm.tag_selection.error", {
        mode: "llm",
        error: error.message,
        rawModelText: error.rawModelText || ""
      });
      const retrieval = await searchResourceDatabase(...common, { tagMode: "rules" });
      return {
        ...retrieval,
        tagSelection: {
          requestedMode: "llm",
          effectiveMode: "rules-fallback",
          usedLlm: false,
          autoReasons: [],
          warning: `LLM 标签选择失败，已使用规则兜底：${error.message}`,
          rawModelText: error.rawModelText || ""
        }
      };
    }
  }

  const ruleRetrieval = await searchResourceDatabase(...common, { tagMode: "rules" });
  if (activeInput !== input) return ruleRetrieval;
  const decision = evaluateRuleRetrieval(input.problem, ruleRetrieval, config.tagPlanner);
  logger?.log("tag_selection.auto_rule_pass", {
    decision,
    diagnostics: ruleRetrieval.diagnostics,
    matchedTags: ruleRetrieval.matchedTags,
    results: ruleRetrieval.results
  });
  if (!decision.useLlm) {
    return {
      ...ruleRetrieval,
      tagSelection: {
        requestedMode: "auto",
        effectiveMode: "rules",
        usedLlm: false,
        autoReasons: []
      }
    };
  }

  ui.setStatus("正在扩大查找范围…", "loading");
  let plan;
  try {
    logger?.log("llm.tag_selection.request", {
      mode: "auto",
      modelName: settings.modelName,
      reasons: decision.reasons,
      problem: input.problem,
      place: input.place,
      selectedGroup: input.selectedGroup
    });
    plan = await runTagPlanner(input, settings, logger);
    logger?.log("llm.tag_selection.output", {
      tags: plan.tags,
      summary: plan.summary,
      parseWarning: plan.parseWarning || null,
      rawModelText: plan.rawModelText
    });
    const retrieval = await searchResourceDatabase(...common, {
      tagMode: "combined",
      providedTags: plan.tags
    });
    return {
      ...retrieval,
      tagSelection: {
        requestedMode: "auto",
        effectiveMode: getTagSelectionEffectiveMode("combined", plan),
        usedLlm: true,
        autoReasons: decision.reasons,
        llmSummary: plan.summary,
        rawModelText: plan.rawModelText,
        warning: plan.parseWarning || ""
      }
    };
  } catch (error) {
    logger?.log(plan ? "resource.retrieval.error" : "llm.tag_selection.error", {
      mode: "auto",
      error: error.message,
      rawModelText: error.rawModelText || ""
    });
    return {
      ...ruleRetrieval,
      tagSelection: {
        requestedMode: "auto",
        effectiveMode: "rules-fallback",
        usedLlm: false,
        autoReasons: decision.reasons,
        warning: `自动补充标签失败，已保留规则结果：${error.message}`,
        rawModelText: error.rawModelText || ""
      }
    };
  }
}

function runTagPlanner(input, settings, logger) {
  return selectTagsWithModel({
    onRequest: logger.requestObserver("tag_selection"),
    problem: input.problem,
    place: input.place,
    selectedGroup: input.selectedGroup,
    settings,
    tagCatalog: config.tagCatalog,
    plannerConfig: config.tagPlanner,
    prompt: config.prompts.tagSelector,
    session: store.getActiveSession(),
    memories: store.getMemories()
  });
}

function getTagSelectionEffectiveMode(defaultMode, plan) {
  return plan?.fallbackMode === "text-mentions" ? "text-fallback" : defaultMode;
}

function finishAnalysis(problem, analysis, statusText) {
  ui.renderAnalysis(analysis);
  store.saveTurn(problem, analysis);
  renderState();
  ui.setStatus(statusText);
  ui.focusResult();
}

async function refreshModels({ quiet }) {
  const settings = readCurrentSettings();
  ui.setBusy(ui.els.loadModels, true, "读取中");
  if (!quiet) ui.setSettingsMessage("正在读取模型列表…");
  try {
    const models = await fetchModels(settings);
    ui.populateModelSelect(models, settings.modelName);
    const selected = ui.els.modelSelect.value || models.find((model) => !/embed|embedding/i.test(model)) || models[0] || "";
    ui.els.modelSelect.value = selected;
    ui.setConnection(models.includes(selected), selected);
    ui.els.manualModelName.value = "";
    store.saveSettings({ ...readCurrentSettings(), modelName: selected, manualModelName: "" });
    ui.setSettingsMessage(`已读取 ${models.length} 个模型。`, "ready");
  } catch (error) {
    ui.setConnection(false);
    ui.populateModelSelect([settings.modelName], settings.modelName);
    ui.setSettingsMessage(`模型列表读取失败：${error.message}`, "error");
  } finally {
    ui.setBusy(ui.els.loadModels, false, "读取模型");
  }
}

async function testConnection() {
  const settings = readCurrentSettings();
  store.saveSettings(settings);
  ui.setBusy(ui.els.testConnection, true, "测试中");
  ui.setSettingsMessage("正在测试模型连接…");
  try {
    const reply = await callChatCompletion(
      settings,
      [
        { role: "system", content: "只回复 pong，不要解释。" },
        { role: "user", content: "ping" }
      ],
      { maxTokens: 64, timeoutSec: Math.min(settings.timeoutSec, 60) }
    );
    ui.setConnection(true, settings.modelName);
    ui.setSettingsMessage(`连接成功：${reply.content.slice(0, 80)}`, "ready");
  } catch (error) {
    ui.setConnection(false);
    ui.setSettingsMessage(`连接失败：${error.message}`, "error");
  } finally {
    ui.setBusy(ui.els.testConnection, false, "测试连接");
  }
}

async function compressActiveSession() {
  const session = store.getActiveSession();
  if (!session.turns.length) {
    ui.els.sessionMessage.textContent = "当前会话没有可压缩内容。";
    return;
  }

  const settings = readCurrentSettings();
  ui.setBusy(ui.els.compressSession, true, "压缩中");

  try {
    const response = await callChatCompletion(
      settings,
      [
        { role: "system", content: config.prompts.sessionCompressor },
        { role: "user", content: JSON.stringify({ existingSummary: session.summary, turns: session.turns, memories: store.getMemories() }, null, 2) }
      ],
      { maxTokens: 360, timeoutSec: Math.min(settings.timeoutSec, 90) }
    );
    store.updateActiveSummary(response.content.trim().slice(0, 900));
    ui.els.sessionMessage.textContent = "会话已压缩。";
  } catch (error) {
    store.updateActiveSummary(store.buildLocalSessionSummary(session));
    ui.els.sessionMessage.textContent = `大模型压缩失败，已使用本地摘要：${error.message}`;
  } finally {
    ui.setBusy(ui.els.compressSession, false, "压缩");
    renderState();
  }
}

function deleteMemory(id) {
  store.deleteMemory(id);
  renderState();
}

function renderState() {
  ui.renderSessions(store.getSessions(), store.getActiveSessionId());
  ui.renderMemories(store.getMemories(), deleteMemory);
}

function readCurrentSettings() {
  return ui.readSettings(store.getSettings());
}

function escapeError(error) {
  return String(error?.message || error).replace(/[<>&]/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[char]);
}
