const tagModes = { auto: "自动选词", rules: "规则选词", llm: "LLM 选词" };
const analysisModes = { "local-only": "本地分析", "llm-first": "LLM 优先", "llm-only": "LLM 分析" };

export function maskContacts(text) {
  return String(text)
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[邮箱]")
    .replace(/\b\d{17}[\dxX]\b/g, "[证件号]")
    .replace(/(?:\+?86[- ]?)?(?:1[3-9]\d[- ]?\d{4}[- ]?\d{4}|(?:\(?0\d{2,3}\)?[- ]?)?\d{7,8})/g, "[电话]");
}

function tagsText(tags = []) {
  return tags.map((tag) => {
    const sources = tag.sources || [];
    const origin = tag.direct === false ? "关联" : sources.includes("llm")
      ? (sources.length > 1 ? "规则+LLM" : "LLM") : "规则";
    return (tag.label || tag.id) + " · " + origin + " " + Math.round(tag.weight * 100) + "%";
  }).join(" / ");
}

function resourcesText(results = []) {
  return results.map((item, index) => [
    (index + 1) + ". " + item.name + " · " + item.score + " 分",
    ...(item.reasons || [])
  ].join("\n")).join("\n\n");
}

function matchesText(tags) {
  return (tags || []).filter((tag) => tag.terms?.length)
    .map((tag) => "「" + tag.terms.join("、") + "」 → " + tag.label).join("\n");
}

export function startTrace({ runId, payload }, time = Date.now()) {
  const { input, settings } = payload;
  return {
    id: runId, time, state: "运行中", question: input.problem, place: input.place,
    mode: [tagModes[settings.tagSearchMode], analysisModes[settings.analysisMode]].join(" · "),
    steps: [], requests: 0
  };
}

// Project the existing debug events onto a small, presentation-safe set of fields.
export function updateTrace(run, { event, payload: p }, labels, now = Date.now()) {
  if (run.state !== "运行中" && event !== "guide.stage" && !event.startsWith("guide.checklist.")) return;
  // Changing the exam stage may append a row while a background request is running.
  const last = () => run.steps.findLast((step) => !step.manual);
  function add(icon, title, summary, state = "完成", fields = {}) {
    const step = { icon, title, summary, state, fields, time: now };
    run.steps.push(step);
    return step;
  }
  function finish(summary, state = "完成") {
    const step = last();
    step.state = state;
    step.summary = summary;
    step.elapsed = now - step.time;
    return step;
  }
  function end(state) {
    run.state = state;
    run.elapsed = now - run.time;
  }
  switch (event) {
    case "rules.initial_analysis":
      add("SlidersHorizontal", "本地规则匹配", p.intention, "完成", {
        "问题域": p.domains.map((key) => labels.domainLabels[key] || key).join(" / "),
        "身份": labels.groupLabels[p.group] || p.group,
        "紧急程度": p.urgency,
        "限制条件": p.constraints?.join(" / ")
      });
      break;
    case "tag_selection.rules_only":
      add("Cpu", "LLM 标签选择", "已设置为纯规则选词", "跳过");
      break;
    case "tag_selection.auto_rule_pass": {
      const reason = p.decision.useLlm ? p.decision.reasons.join("；") : p.results[0]?.guide
        ? "命中地区与事项规则，无需模型补充标签" : "规则检索已完成，无需模型补充标签";
      add("Search", "自动选词判断", reason, "完成", {
        "命中词": matchesText(p.matchedTags),
        "直接标签": tagsText(p.matchedTags),
        "首轮检索": p.results.length + " 个候选，首位 " + (p.diagnostics?.topScore || 0) + " 分"
      });
      if (!p.decision.useLlm) add("Cpu", "LLM 标签选择", "本次采用规则标签", "跳过");
      break;
    }
    case "llm.tag_selection.request":
    case "llm.analysis.request_prepared": {
      const tagging = event.includes("tag_selection");
      const title = tagging ? "LLM 标签选择" : p.supplement ? "LLM 补充检索词" : "LLM 解决方案分析";
      add("Cpu", title, "检查模型是否在线…", "进行中", {
        "模型": p.modelName || "未选择",
        "任务": tagging ? "从标签池选取相关标签并给出置信度" : p.supplement
          ? "只补充搜索词，首条行动和电话以官方记录为准" : "结合候选资源、网页和地点线索生成行动方案",
        "触发原因": p.reasons?.join("；")
      });
      break;
    }
    case "llm.tag_selection.sent":
    case "llm.analysis.sent": {
      const step = last();
      step.attempts = (step.attempts || 0) + 1;
      run.requests++;
      step.summary = p.model + " · 已发出请求，等待模型回复…";
      step.fields["请求 " + step.attempts] = [
        p.model, p.transport === "proxy" ? "本地代理" : "直连", p.format, "上限 " + p.limit + " tokens"
      ].join(" · ");
      break;
    }
    case "llm.tag_selection.output": {
      const step = finish(p.summary || "选出 " + p.tags.length + " 个标签", p.parseWarning ? "有提示" : "完成");
      step.fields["标签结果"] = p.tags.map((tag) => [
        labels.tagCatalog.tags.find((item) => item.id === tag.id)?.label || tag.id,
        tag.source === "rule" ? "文本规则" : "LLM",
        Math.round(tag.confidence * 100) + "%", tag.reason
      ].filter(Boolean).join(" · ")).join("\n");
      step.fields["解析提示"] = p.parseWarning;
      step.raw = p.rawModelText;
      break;
    }
    case "llm.analysis.raw_output": {
      const step = finish(p.parseWarning ? "回复未通过 JSON 解析，保留本地结果" : "收到并解析模型回复", p.parseWarning ? "回退" : "完成");
      step.raw = p.rawModelText;
      break;
    }
    case "llm.analysis.error":
    case "llm.tag_selection.error": {
      const step = finish(last().attempts ? "请求或解析失败，保留本地结果" : "模型检查未通过，未发送生成请求", "回退");
      step.fields["原因"] = p.error;
      step.raw = p.rawModelText;
      break;
    }
    case "resource.retrieval.result":
      add("Database", "SQLite 资源检索", p.needsDistrict ? "缺少地区，暂不选定入口" :
        p.results.length ? "首选：" + p.results[0].name : "未找到候选资源", "完成", {
        "检索方式": p.tagSelection?.effectiveMode === "text-fallback" ? "模型文本中的规则匹配" :
          { rules: "规则标签", llm: "模型标签", combined: "规则 + 模型标签" }[p.tagMode],
        "命中词": matchesText(p.matchedTags),
        "直接标签": tagsText(p.matchedTags),
        "关联扩展": tagsText(p.expandedTags),
        "排序依据": p.results[0]?.guide ? "地区和事项同时命中的专属入口优先，其余按相关度排序。" : "按相关度得分排序。",
        "候选排名与依据": resourcesText(p.results)
      });
      break;
    case "resource.retrieval.error":
      add("Database", "SQLite 资源检索", "检索失败，使用本地规则结果", "回退", { "原因": p.error });
      break;
    case "guide.ready":
      add("FileText", "官方依据已匹配", p.step, "完成", { "适用文件": p.sources.join("\n") });
      break;
    case "external_context.start":
      add("Globe2", "联网与地图查找", p.searches.length ? "正在查找" + p.searches.join("和") + "线索…" : "未启用联网查找或缺少地点",
        p.searches.length ? "进行中" : "跳过", { "执行项": p.searches.join("、"), "搜索词": p.queries.join("\n") });
      break;
    case "external_context.collected":
      if (last().state !== "跳过") {
        const searches = last().fields["执行项"];
        const counts = [
          searches.includes("网页") && "网页线索 " + p.webCount + " 条",
          searches.includes("地点") && "地图线索 " + p.mapCount + " 条"
        ].filter(Boolean);
        const step = finish(counts.join(" · "), p.errors.length ? "有提示" : "完成");
        step.fields["查找提示"] = p.errors.join("\n");
      }
      break;
    case "external_context.error":
      finish("外部查找失败", "回退").fields["原因"] = p.error;
      break;
    case "analysis.final.local_only":
      add("Cpu", "LLM 解决方案分析", "已设置为本地分析", "跳过");
      break;
    case "analysis.end":
      add("ListChecks", "整理并展示结果", p.step, "完成", {
        "首条建议来源": p.source, "行动清单": p.checklist?.join("\n"), "最终搜索词": p.queries?.join("\n")
      });
      end(run.steps.some((s) => s.state === "回退") ? "完成，有回退" : "已完成");
      break;
    case "analysis.needs_district":
      add("MapPin", "等待补充地区", "需先确认学籍区或报名区，暂不生成方案", "待补充");
      end("待补充");
      break;
    case "analysis.cancelled":
      if (last()?.state === "进行中") finish("已离开本次提问，后续返回不再采用", "中断");
      end("已中断");
      break;
    case "guide.checklist.start":
      return Object.assign(add("Cpu", "LLM 生成准备清单", "检查模型是否在线…", "进行中", {
        "申报阶段": p.stage, "模型": p.model || "未选择"
      }), { manual: true, checklistId: p.id });
    case "guide.checklist.sent":
    case "guide.checklist.done":
    case "guide.checklist.cancel": {
      const step = run.steps.find((item) => item.checklistId === p.id);
      if (!step || step.state !== "进行中") return;
      if (event.endsWith(".sent")) {
        run.requests++;
        step.summary = "已发出请求，等待模型回复…";
        step.fields["请求"] = [p.model, p.transport === "proxy" ? "本地代理" : "直连", p.format, "上限 " + p.limit + " tokens"].join(" · ");
      } else {
        const cancelled = event.endsWith(".cancel");
        step.elapsed = now - step.time;
        step.state = cancelled ? "中断" : p.generated ? "完成" : "回退";
        step.summary = cancelled ? "请求已取消，回复不再采用" : p.generated ? "已按当前阶段生成准备项" : "模型不可用或未返回合格准备项，保留本地清单";
        step.fields["原因"] = p.error;
        step.fields["准备项"] = p.checklist?.join("\n");
        step.raw = p.rawModelText;
      }
      return step;
    }
    case "guide.stage":
      return Object.assign(add("ListChecks", "调整情况 · " + p.label, p.step), { manual: true });
    default:
      return;
  }
  return last();
}
