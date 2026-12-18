export function evaluateRuleRetrieval(problem, retrieval, plannerConfig = {}) {
  // More tags cannot establish a missing district or improve a verified local route.
  if (retrieval?.needsDistrict || retrieval?.results?.[0]?.guide) return { useLlm: false, reasons: [] };
  const diagnostics = retrieval?.diagnostics || {};
  const trigger = plannerConfig.automaticTrigger || {};
  const complexity = trigger.complexity || {};
  const reasons = [];

  if ((diagnostics.specificTagCount || 0) < Number(trigger.minimumSpecificTagCount)) {
    reasons.push("规则没有识别到具体事项或意图标签");
  }
  if ((diagnostics.topScore || 0) < Number(trigger.lowTopScore)) {
    reasons.push("规则候选的最高相关度偏低");
  }
  if (
    (diagnostics.resultCount || 0) > 1 &&
    (diagnostics.topScore || 0) < Number(trigger.ambiguityTopScoreCeiling) &&
    (diagnostics.scoreGap ?? Number.POSITIVE_INFINITY) < Number(trigger.maximumAmbiguousScoreGap)
  ) {
    reasons.push("规则候选前两名难以区分");
  }
  if (isClearlyComplex(problem, complexity)) {
    reasons.push("问题包含多个并列事项或诉求");
  }

  return {
    useLlm: reasons.length > 0,
    reasons
  };
}

function isClearlyComplex(problem, complexity) {
  const text = String(problem || "").trim();
  if (text.length < Number(complexity.minimumTextLength)) return false;
  const markerPattern = new RegExp(complexity.parallelMarkerPattern, "g");
  const parallelMarkers = text.match(markerPattern) || [];
  const minimumClauseLength = Number(complexity.minimumClauseLength);
  const minimumClauseCount = Number(complexity.minimumClauseCount);
  const clauses = text
    .split(/[，。；！？,;!?]/)
    .map((part) => part.trim())
    .filter((part) => part.length >= minimumClauseLength);
  return parallelMarkers.length >= 1 || clauses.length >= minimumClauseCount;
}
