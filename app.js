import { analyzeWithModel, callChatCompletion, fetchModels } from "./src/ai.js";
import { loadAppConfig } from "./src/config.js";
import { createAnalysisLogger, summarizeAnalysisForLog, summarizeExternalContextForLog } from "./src/debug-log.js";
import { collectExternalContext, searchResourceDatabase } from "./src/external-tools.js";
import { createRulesEngine } from "./src/rules.js";
import { createStore } from "./src/store.js";
import { selectTagsWithModel } from "./src/tag-planner.mjs";
import { evaluateRuleRetrieval } from "./src/tag-planner-policy.mjs";
import { createUi } from "./src/ui.js";

let config;
let rules;
let store;
let ui;

boot();

async function boot() {
  try {
    config = await loadAppConfig();
    rules = createRulesEngine(config);
    store = createStore(config.defaultSettings);
    ui = createUi(config);

    ui.loadSettingsIntoForm(store.getSettings());
    ui.renderSessions(store.getSessions(), store.getActiveSessionId());
    ui.renderMemories(store.getMemories(), deleteMemory);
    bindUiEvents();
    await refreshModels({ quiet: true });
  } catch (error) {
    console.error(error);
    document.body.innerHTML = `<main style="padding:24px;font-family:sans-serif"><h1>InfoBridge 启动失败</h1><p>${escapeError(error)}</p></main>`;
  }
}

function bindUiEvents() {
  ui.bindEvents({
    onRun: runAnalysis,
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
      store.setActiveSession(id);
      renderState();
    },
    onNewSession: () => {
      const name = prompt("新会话名称", "新会话");
      if (!name) return;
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
      if (!store.deleteSession(session.id)) alert("至少保留一个会话。");
      renderState();
    },
    onClearSession: () => {
      const session = store.getActiveSession();
      if (!confirm(`清空会话「${session.title}」的上下文？`)) return;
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

async function runAnalysis() {
  const input = ui.getProblemInput();
  if (!input.problem) {
    ui.els.problem.focus();
    return;
  }

  const settings = readCurrentSettings();
  const logger = createAnalysisLogger(input, settings);
  store.saveSettings(settings);
  let fallback = rules.analyzeProblem(input.problem, input.place, input.selectedGroup);
  logger.log("rules.initial_analysis", summarizeAnalysisForLog(fallback));
  let externalContext = { web: [], map: [], errors: [] };

  ui.setBusy(ui.els.run, true, "分析中");
  ui.setStatus("正在检索本地资源数据库", "loading");

  try {
    const retrieval = await retrieveResources(input, fallback, settings, logger);
    if (retrieval.tagSelection?.warning) {
      externalContext.errors.push(retrieval.tagSelection.warning);
    }
    logger.log("resource.retrieval.result", {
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

  ui.setStatus("正在准备外部线索", "loading");

  try {
    const collected = await collectExternalContext(input.problem, input.place, fallback, settings, rules);
    externalContext = {
      ...collected,
      errors: [...externalContext.errors, ...(collected.errors || [])]
    };
    logger.log("external_context.collected", summarizeExternalContextForLog(externalContext));
  } catch (error) {
    externalContext.errors.push(error.message);
    logger.log("external_context.error", { error: error.message });
  }

  if (settings.analysisMode === "local-only") {
    const analysis = {
      ...fallback,
      source: fallback.retrievalStrategy ? "SQLite 标签检索 + 本地拆解" : "本地规则",
      webResults: externalContext.web,
      mapResults: externalContext.map,
      modelNote: "当前未调用解决方案分析大模型；数据库标签选择是否调用模型由“数据库标签选择”设置独立决定。"
    };
    logger.log("analysis.final.local_only", summarizeAnalysisForLog(analysis));
    finishAnalysis(input.problem, analysis, "数据库检索已完成", "ready");
    ui.setBusy(ui.els.run, false, "拆解并找路径");
    return;
  }

  ui.setStatus("大模型正在拆解问题", "loading");

  try {
    logger.log("llm.analysis.request_prepared", {
      modelName: settings.modelName,
      externalContext: summarizeExternalContextForLog(externalContext),
      fallback: summarizeAnalysisForLog(fallback),
      candidateResourceCount: fallback.paths.length
    });
    const analysis = await analyzeWithModel({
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
    finishAnalysis(input.problem, analysis, analysis.parseWarning ? "模型返回已诊断" : "大模型分析完成", analysis.parseWarning ? "error" : "ready");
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
    finishAnalysis(input.problem, analysis, settings.analysisMode === "llm-only" ? "大模型失败" : "已用本地规则兜底", "error");
  } finally {
    ui.setBusy(ui.els.run, false, "拆解并找路径");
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
    ui.setStatus("大模型正在从标签池选词", "loading");
    try {
      logger?.log("llm.tag_selection.request", {
        mode: "llm",
        modelName: settings.modelName,
        problem: input.problem,
        place: input.place,
        selectedGroup: input.selectedGroup
      });
      const plan = await runTagPlanner(input, settings);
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

  ui.setStatus("规则匹配不足，正在调用大模型补充标签", "loading");
  try {
    logger?.log("llm.tag_selection.request", {
      mode: "auto",
      modelName: settings.modelName,
      reasons: decision.reasons,
      problem: input.problem,
      place: input.place,
      selectedGroup: input.selectedGroup
    });
    const plan = await runTagPlanner(input, settings);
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
    logger?.log("llm.tag_selection.error", {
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

function runTagPlanner(input, settings) {
  return selectTagsWithModel({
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

function finishAnalysis(problem, analysis, statusText, statusState) {
  ui.renderAnalysis(analysis, store.getActiveSession());
  store.saveTurn(problem, analysis);
  renderState();
  ui.setStatus(statusText, statusState);
}

async function refreshModels({ quiet }) {
  const settings = readCurrentSettings();
  ui.setBusy(ui.els.loadModels, true, "读取中");
  if (!quiet) ui.setStatus("正在读取模型列表", "loading");
  try {
    const models = await fetchModels(settings);
    ui.populateModelSelect(models, settings.modelName);
    const selected = ui.els.modelSelect.value || models.find((model) => !/embed|embedding/i.test(model)) || models[0];
    ui.els.modelSelect.value = selected;
    ui.els.manualModelName.value = "";
    store.saveSettings({ ...readCurrentSettings(), modelName: selected, manualModelName: "" });
    ui.setSettingsMessage(`已读取 ${models.length} 个模型。`, "ready");
    if (!quiet) ui.setStatus("模型列表读取成功", "ready");
  } catch (error) {
    ui.populateModelSelect([settings.modelName], settings.modelName);
    ui.setSettingsMessage(`模型列表读取失败：${error.message}`, "error");
    if (!quiet) ui.setStatus("读取模型失败", "error");
  } finally {
    ui.setBusy(ui.els.loadModels, false, "读取模型");
  }
}

async function testConnection() {
  const settings = readCurrentSettings();
  store.saveSettings(settings);
  ui.setBusy(ui.els.testConnection, true, "测试中");
  ui.setStatus("正在测试模型连接", "loading");
  try {
    const reply = await callChatCompletion(
      settings,
      [
        { role: "system", content: "只回复 pong，不要解释。" },
        { role: "user", content: "ping" }
      ],
      { maxTokens: 64, timeoutSec: Math.min(settings.timeoutSec, 60) }
    );
    ui.setSettingsMessage(`连接成功：${reply.content.slice(0, 80)}`, "ready");
    ui.setStatus("模型连接成功", "ready");
  } catch (error) {
    ui.setSettingsMessage(`连接失败：${error.message}`, "error");
    ui.setStatus("模型连接失败", "error");
  } finally {
    ui.setBusy(ui.els.testConnection, false, "测试连接");
  }
}

async function compressActiveSession() {
  const session = store.getActiveSession();
  if (!session.turns.length) {
    ui.setSettingsMessage("当前会话没有可压缩内容。", "error");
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
    ui.setSettingsMessage("会话已压缩。", "ready");
  } catch (error) {
    store.updateActiveSummary(store.buildLocalSessionSummary(session));
    ui.setSettingsMessage(`大模型压缩失败，已使用本地摘要：${error.message}`, "error");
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
