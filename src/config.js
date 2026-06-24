import { fetchJson, fetchText } from "./utils.js";

export async function loadAppConfig() {
  const [settings, resources, tags, patterns, problemPrompt, compressionPrompt] = await Promise.all([
    fetchJson("config/default-settings.json"),
    fetchJson("data/resources.json"),
    fetchJson("data/tags.json"),
    fetchJson("data/patterns.json"),
    fetchText("prompts/problem-agent.md"),
    fetchText("prompts/session-compressor.md")
  ]);

  if (!Array.isArray(resources.resources) || !resources.resources.length) {
    throw new Error("data/resources.json 缺少 resources 数组");
  }

  return {
    defaultSettings: settings,
    resourceGraph: resources.resources,
    domainLabels: tags.domainLabels || {},
    groupLabels: tags.groupLabels || {},
    tagCatalog: tags,
    patterns,
    prompts: {
      problemAgent: problemPrompt,
      sessionCompressor: compressionPrompt
    }
  };
}
