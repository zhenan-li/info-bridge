import { fetchJson, fetchText } from "./utils.js";

export async function loadAppConfig() {
  const [
    settings,
    tagPlanner,
    resources,
    tags,
    patterns,
    problemPrompt,
    guideSupplement,
    compressionPrompt,
    tagSelectorPrompt
  ] = await Promise.all([
    fetchJson("config/default-settings.json"),
    fetchJson("config/tag-planner.json"),
    fetchJson("data/resources.json"),
    fetchJson("data/tags.json"),
    fetchJson("data/patterns.json"),
    fetchText("prompts/problem-agent.md"),
    fetchText("prompts/guide-supplement.md"),
    fetchText("prompts/session-compressor.md"),
    fetchText("prompts/tag-selector.md")
  ]);

  if (!Array.isArray(resources.resources) || !resources.resources.length) {
    throw new Error("data/resources.json 缺少 resources 数组");
  }
  validateTagPlannerConfig(tagPlanner);

  return {
    defaultSettings: settings,
    tagPlanner,
    resourceGraph: resources.resources,
    domainLabels: tags.domainLabels || {},
    groupLabels: tags.groupLabels || {},
    tagCatalog: tags,
    patterns,
    prompts: {
      problemAgent: problemPrompt,
      guideSupplement,
      sessionCompressor: compressionPrompt,
      tagSelector: tagSelectorPrompt
    }
  };
}

function validateTagPlannerConfig(config) {
  const requiredNumbers = [
    ["automaticTrigger.minimumSpecificTagCount", config.automaticTrigger?.minimumSpecificTagCount],
    ["automaticTrigger.lowTopScore", config.automaticTrigger?.lowTopScore],
    ["automaticTrigger.ambiguityTopScoreCeiling", config.automaticTrigger?.ambiguityTopScoreCeiling],
    ["automaticTrigger.maximumAmbiguousScoreGap", config.automaticTrigger?.maximumAmbiguousScoreGap],
    ["automaticTrigger.complexity.minimumTextLength", config.automaticTrigger?.complexity?.minimumTextLength],
    ["automaticTrigger.complexity.minimumClauseLength", config.automaticTrigger?.complexity?.minimumClauseLength],
    ["automaticTrigger.complexity.minimumClauseCount", config.automaticTrigger?.complexity?.minimumClauseCount],
    ["llmSelection.minimumConfidence", config.llmSelection?.minimumConfidence],
    ["llmSelection.maximumTags", config.llmSelection?.maximumTags],
    ["llmSelection.maximumReasonLength", config.llmSelection?.maximumReasonLength],
    ["llmSelection.maximumSummaryLength", config.llmSelection?.maximumSummaryLength],
    ["llmSelection.maxTokens", config.llmSelection?.maxTokens],
    ["llmSelection.timeoutSec", config.llmSelection?.timeoutSec],
    ["llmSelection.temperature", config.llmSelection?.temperature]
  ];
  for (const [key, value] of requiredNumbers) {
    if (!Number.isFinite(Number(value))) {
      throw new Error(`config/tag-planner.json 缺少有效数值：${key}`);
    }
  }
  if (!config.automaticTrigger?.complexity?.parallelMarkerPattern) {
    throw new Error("config/tag-planner.json 缺少 automaticTrigger.complexity.parallelMarkerPattern");
  }
}
