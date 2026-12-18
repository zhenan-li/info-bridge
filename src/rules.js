import { createExamGuide, examAdvice } from "./exam-guide.mjs";

export function createRulesEngine({ resourceGraph, domainLabels, groupLabels, patterns }) {
  const compile = (pattern) => new RegExp(pattern);
  const compiled = {
    domainRules: (patterns.domainRules || []).map((rule) => ({ ...rule, regex: compile(rule.pattern) })),
    urgencyRules: (patterns.urgencyRules || []).map((rule) => ({ ...rule, regex: compile(rule.pattern) })),
    intentionRules: (patterns.intentionRules || []).map((rule) => ({ ...rule, regex: compile(rule.pattern) })),
    constraintRules: (patterns.constraintRules || []).map((rule) => ({ ...rule, regex: compile(rule.pattern) })),
    missingFactRules: (patterns.missingFactRules || []).map((rule) => ({ ...rule, regex: compile(rule.unless || "$.^") })),
    searchNouns: (patterns.searchNouns || []).map((rule) => ({ ...rule, regex: compile(rule.pattern) })),
    mapRules: (patterns.mapRules || []).map((rule) => ({ ...rule, regex: compile(rule.pattern) }))
  };

  function analyzeProblem(problem, place, selectedGroup) {
    const normalized = normalize(problem);
    const domains = detectDomains(normalized, selectedGroup);
    const urgency = detectUrgency(normalized);
    const inferredGroup = inferGroup(domains, selectedGroup);
    const intention = inferIntention(normalized);
    const constraints = inferConstraints(normalized);
    const missingFacts = inferMissingFacts(normalized, domains);
    const paths = scorePaths(normalized, domains, inferredGroup);
    const steps = buildActionSteps(paths, intention);
    const queries = buildQueries(problem, place, paths, domains);
    const takeawayChecklist = buildTakeawayChecklist(place, paths, intention, missingFacts, queries);

    return {
      problem,
      place: place || "未填写",
      domains,
      urgency,
      group: inferredGroup,
      intention,
      constraints,
      missingFacts,
      paths,
      steps,
      queries,
      takeawayChecklist
    };
  }

  function inferMapQueries(problem, fallback) {
    const queries = [];
    for (const rule of compiled.mapRules) {
      const domainMatched = (rule.domains || []).some((domain) => fallback.domains.includes(domain));
      if (rule.regex.test(problem) || domainMatched) queries.push(...(rule.queries || []));
    }
    return [...new Set(queries.length ? queries : patterns.fallbackMapQueries || ["社区事务受理服务中心"])];
  }

  function applyResourceRetrieval(analysis, retrieval) {
    if (retrieval?.needsDistrict) return { ...analysis, needsDistrict: true };
    if (!retrieval?.results?.length) return analysis;
    const place = analysis.place === "未填写" ? "" : analysis.place;
    const result = {
      ...analysis,
      paths: retrieval.results,
      matchedTags: retrieval.matchedTags || [],
      expandedTags: retrieval.expandedTags || [],
      retrievalStrategy: retrieval.strategy || "sqlite-tag-relations",
      retrievalDiagnostics: retrieval.diagnostics || {},
      tagSelection: retrieval.tagSelection || null
    };
    const primary = result.paths[0];
    if (primary.guide === "sportsExamChange") {
      const guide = createExamGuide(analysis.problem, primary, patterns.sportsExamChange);
      const year = guide.year ? guide.year + "年" : "";
      return {
        ...result,
        guide,
        ...examAdvice(guide, guide.stageId),
        intention: "核对体育中考选测项目能否更改",
        place: primary.region,
        paths: [primary],
        constraints: [primary.risk],
        missingFacts: [],
        queries: [
          `site:xuhui.gov.cn ${year}徐汇区初中毕业升学体育考试工作实施细则`,
          "site:shanghai.gov.cn 上海市初中毕业升学体育考试工作实施方案 选定",
          `site:xuhui.gov.cn ${year}徐汇区教育局招生考试中心 接待时间与咨询电话`
        ]
      };
    }
    const queries = buildQueries(analysis.problem, place, result.paths, analysis.domains);
    return {
      ...result,
      steps: buildActionSteps(result.paths, analysis.intention),
      queries,
      takeawayChecklist: buildTakeawayChecklist(place, retrieval.results, analysis.intention, analysis.missingFacts, queries)
    };
  }

  function normalize(text) {
    return text.toLowerCase().replace(/\s+/g, " ");
  }

  function detectDomains(text, selectedGroup) {
    const domains = new Set();
    if (selectedGroup !== "auto") domains.add(selectedGroup);
    compiled.domainRules.forEach((rule) => {
      if (rule.regex.test(text)) rule.domains.forEach((domain) => domains.add(domain));
    });
    if (domains.size === 0) domains.add("general");
    return [...domains];
  }

  function detectUrgency(text) {
    const match = compiled.urgencyRules.find((rule) => rule.regex.test(text));
    return match?.level || "低";
  }

  function inferGroup(domains, selectedGroup) {
    if (selectedGroup !== "auto") return selectedGroup;
    return ["disabled", "student", "elder", "worker", "low_income"].find((group) => domains.includes(group)) || "general";
  }

  function inferIntention(text) {
    const match = compiled.intentionRules.find((rule) => rule.regex.test(text));
    return match?.intention || "把模糊问题拆成可执行路线";
  }

  function inferConstraints(text) {
    const constraints = compiled.constraintRules
      .filter((rule) => rule.regex.test(text))
      .map((rule) => rule.constraint);
    return constraints.length ? constraints : ["需要确认属地、主体和可操作下一步"];
  }

  function inferMissingFacts(text, domains) {
    return compiled.missingFactRules
      .filter((rule) => !rule.requiresDomain || domains.includes(rule.requiresDomain))
      .filter((rule) => !rule.regex.test(text))
      .map((rule) => rule.fact)
      .slice(0, 4);
  }

  function scorePaths(text, domains, group) {
    return resourceGraph
      .filter((resource) => !resource.scope)
      .map((resource) => {
        let score = 0;
        const reasons = [];
        resource.domains.forEach((domain) => {
          if (domains.includes(domain)) {
            score += 18;
            reasons.push(`匹配「${domainLabels[domain] || domain}」`);
          }
        });
        if (resource.domains.includes(group)) {
          score += 12;
          reasons.push(`适合「${groupLabels[group] || group}」`);
        }
        resource.triggers.forEach((trigger) => {
          if (text.includes(trigger.toLowerCase())) score += 7;
        });
        if (resource.id === "hotline-12345" && /不知道|找谁|管这个|电话|部门|流程/.test(text)) {
          score += 20;
          reasons.push("适合作为路由工单");
        }
        return { ...resource, score: Math.min(score, 100), reasons: [...new Set(reasons)].slice(0, 4) };
      })
      .filter((resource) => resource.score > 18)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
  }

  function buildActionSteps(paths, intention) {
    const primary = paths[0];
    const second = paths[1];
    return [
      primary
        ? `先向「${primary.name}」确认是否受理；如不受理，请对方告知负责科室。`
        : `向办理地的政务咨询窗口询问「${intention}」由哪个部门受理。`,
      "保存证据：网页链接、电话时间、接线部门、答复原话、工单编号、材料清单。",
      second
        ? `如果第一条路径含糊，平行联系「${second.name}」交叉核验，避免被单一路径卡住。`
        : "若答复模糊，追加追问：请明确政策依据、负责科室、办理窗口和预计答复时间。"
    ];
  }

  function buildQueries(problem, place, paths, domains) {
    const cleanPlace = place || "所在地";
    const noun = inferSearchNoun(problem, domains);
    const queries = [
      `${cleanPlace} ${noun} 官方`,
      `${cleanPlace} ${noun} 办理 条件 材料`,
      `${cleanPlace} ${noun} 负责 科室 电话`
    ];
    paths.slice(0, 3).forEach((path) => queries.push(`${cleanPlace} ${path.name.replace(/\//g, " ")} ${noun}`));
    if (domains.includes("disabled")) queries.push(`${cleanPlace} 残联 ${noun} 12385`);
    if (domains.includes("education")) queries.push(`${cleanPlace} 教育局 ${noun} 体卫艺科 考试中心`);
    if (domains.includes("legal")) queries.push(`${cleanPlace} 公共法律服务 ${noun} 12348`);
    return [...new Set(queries)].slice(0, 8);
  }

  function buildTakeawayChecklist(place, paths, intention, missingFacts, queries) {
    const location = place || "所在地";
    const primary = paths[0];
    const second = paths[1];
    const checklist = [
      `写清一句话诉求：我在${location}，目标是「${intention}」。`
    ];

    if (missingFacts?.length) {
      checklist.push(`先补齐关键信息：${missingFacts.slice(0, 2).join("；")}。`);
    }

    checklist.push(
      primary
        ? `优先联系「${primary.name}」，询问是否归口、若不归口谁管、能否给负责科室或工单编号。`
        : "优先通过 12345、本地政务平台或社区事务受理窗口建立可追踪工单。"
    );

    checklist.push("记录核验过程：网页链接、电话时间、接线部门、答复原话、工单编号和材料清单。");

    if (second) {
      checklist.push(`如果第一条路径答复含糊，平行联系「${second.name}」交叉核验。`);
    } else {
      checklist.push("如果答复含糊，追问政策依据、负责科室、办理窗口和预计答复时间。");
    }

    if (queries?.[0]) {
      checklist.push(`用官方渠道复核搜索词：「${queries[0]}」。`);
    }

    checklist.push("不要只听口头结论；无法办理时要求说明原因、依据和下一步可转办入口。");
    return [...new Set(checklist)].slice(0, 7);
  }

  function inferSearchNoun(problem, domains) {
    const explicit = compiled.searchNouns.find((rule) => rule.regex.test(problem));
    if (explicit) return explicit.noun;
    for (const [domain, noun] of Object.entries(patterns.domainSearchNouns || {})) {
      if (domains.includes(domain)) return noun;
    }
    return "政务服务";
  }

  return {
    analyzeProblem,
    applyResourceRetrieval,
    inferMapQueries
  };
}

export function buildSearchLinks(query) {
  return [
    { title: `必应搜索：${query}`, url: `https://www.bing.com/search?q=${encodeURIComponent(query)}`, snippet: "外部搜索链接，需自行打开核验。", source: "link" },
    { title: `百度搜索：${query}`, url: `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`, snippet: "外部搜索链接，需自行打开核验。", source: "link" }
  ];
}

export function buildMapLink(place, query) {
  const keyword = `${place || ""} ${query}`.trim();
  return {
    title: `地图搜索：${keyword}`,
    url: `https://uri.amap.com/search?keyword=${encodeURIComponent(keyword)}`,
    snippet: "高德地图外部搜索链接。",
    source: "map-link"
  };
}
