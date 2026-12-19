import { callChatCompletion, parseModelJson } from "./ai.js";

export async function selectTagsWithModel({
  problem,
  place,
  selectedGroup,
  settings,
  tagCatalog,
  plannerConfig,
  prompt,
  onRequest,
  session,
  memories
}) {
  const selection = plannerConfig.llmSelection || {};
  const maximumTags = Number(selection.maximumTags);
  const tagPool = (tagCatalog.tags || []).map((tag) => ({
    id: tag.id,
    label: tag.label,
    category: tag.category,
    aliases: tag.aliases || []
  }));
  const tagIndex = createTagIndex(tagPool);
  const messages = [
    { role: "system", content: prompt },
    {
      role: "user",
      content: JSON.stringify(
        {
          problem,
          place: place || "未填写",
          selectedGroup,
          sessionSummary: session?.summary || "",
          memories: (memories || []).map((item) => item.text),
          maximumTags,
          tagPool
        },
        null,
        2
      )
    }
  ];
  const baseOptions = {
    onRequest,
    maxTokens: Number(selection.maxTokens),
    timeoutSec: Math.min(settings.timeoutSec, Number(selection.timeoutSec)),
    temperature: Number(selection.temperature),
    allowReasoningContent: selection.allowReasoningContent === true
  };
  const response = await callTagPlannerCompletion(settings, messages, baseOptions, selection, tagPool);

  const parsed = parseModelJson(response.content);
  if (!parsed.ok) {
    const textTags = selection.acceptTextMentions === true
      ? extractTagsFromText(response.content, tagIndex, selection, maximumTags)
      : [];
    if (textTags.length) {
      return {
        tags: textTags,
        complexity: "simple",
        summary: "模型未返回严格 JSON，已从模型文本中识别标签",
        rawModelText: response.content,
        parseWarning: `标签选择器没有返回有效 JSON：${parsed.error}`,
        fallbackMode: "text-mentions"
      };
    }
    throwTagPlannerError(`标签选择器没有返回有效 JSON：${parsed.error}`, response.content);
  }

  let fallbackMode = null;
  const tags = normalizeModelTags(parsed.value, tagIndex, selection, maximumTags);
  if (!tags.length && selection.acceptTextMentions === true) {
    const textTags = extractTagsFromText(JSON.stringify(parsed.value), tagIndex, selection, maximumTags);
    if (textTags.length) {
      tags.push(...textTags);
      fallbackMode = "text-mentions";
    }
  }

  if (!tags.length) {
    throwTagPlannerError("标签选择器没有选出有效标签", response.content);
  }

  return {
    tags: dedupeTags(tags).slice(0, maximumTags),
    complexity: parsed.value.complexity === "complex" ? "complex" : "simple",
    summary: String(parsed.value.summary || "")
      .trim()
      .slice(0, Number(selection.maximumSummaryLength)),
    rawModelText: response.content,
    parseWarning: response.formatWarning || null,
    fallbackMode
  };
}

async function callTagPlannerCompletion(settings, messages, baseOptions, selection, tagPool) {
  try {
    return await callChatCompletion(settings, messages, {
      ...baseOptions,
      payloadExtras: buildTagPlannerPayloadExtras(selection, tagPool, selection.responseFormat)
    });
  } catch (error) {
    const fallbackFormat = selection.fallbackResponseFormat || "text";
    if (selection.responseFormat !== "json_schema" || fallbackFormat !== "text" || !shouldRetryWithoutSchema(error)) {
      throw error;
    }

    const response = await callChatCompletion(settings, messages, {
      ...baseOptions,
      payloadExtras: buildTagPlannerPayloadExtras(selection, tagPool, "text")
    });
    response.formatWarning = `json_schema 请求失败，已降级 text：${error.message}`;
    return response;
  }
}

function normalizeModelTags(modelData, tagIndex, selection, maximumTags) {
  return dedupeTags(
    collectTagCandidates(modelData)
      .map((candidate) => normalizeTagCandidate(candidate, tagIndex, selection))
      .filter(Boolean)
      .filter((tag) => tag.confidence >= Number(selection.minimumConfidence))
      .sort((left, right) => right.confidence - left.confidence)
  ).slice(0, maximumTags);
}

function collectTagCandidates(modelData) {
  if (Array.isArray(modelData)) return modelData;
  if (!modelData || typeof modelData !== "object") return [];

  const directKeys = ["tags", "selectedTags", "selected_tags", "tagIds", "tag_ids", "ids"];
  for (const key of directKeys) {
    const value = modelData[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") return Object.entries(value).map(([id, confidence]) => ({ id, confidence }));
  }

  for (const key of ["result", "selection", "output"]) {
    const nested = collectTagCandidates(modelData[key]);
    if (nested.length) return nested;
  }

  return [];
}

function normalizeTagCandidate(candidate, tagIndex, selection) {
  const reasonLimit = Number(selection.maximumReasonLength);
  if (typeof candidate === "string") {
    const id = resolveTagId(candidate, tagIndex);
    if (!id) return null;
    return {
      id,
      confidence: Number(selection.fallbackLabelConfidence || 0.54),
      reason: "模型以文本形式给出标签"
    };
  }

  if (!candidate || typeof candidate !== "object") return null;
  const rawId = pickFirstString(
    candidate.id,
    candidate.tag_id,
    candidate.tagId,
    candidate.name,
    candidate.label,
    candidate.tag
  );
  const id = resolveTagId(rawId, tagIndex);
  if (!id) return null;

  return {
    id,
    confidence: clampConfidence(
      candidate.confidence ??
        candidate.score ??
        candidate.weight ??
        candidate.probability ??
        selection.fallbackTextConfidence ??
        0.62
    ),
    reason: pickFirstString(candidate.reason, candidate.explanation, candidate.why)
      .slice(0, reasonLimit)
  };
}

function extractTagsFromText(text, tagIndex, selection, maximumTags) {
  const rawText = String(text || "");
  if (!rawText.trim() || /"tagPool"|"maximumTags"|"selectedGroup"/.test(rawText)) return [];
  const normalizedText = normalizeKey(rawText);
  const tags = [];
  for (const tag of tagIndex.tags) {
    const tokens = [tag.id, tag.label, ...(tag.aliases || [])].filter(Boolean);
    if (tokens.some((token) => rawText.includes(token) || normalizedText.includes(normalizeKey(token)))) {
      tags.push({
        id: tag.id,
        confidence: Number(selection.fallbackTextConfidence || 0.62),
        reason: "模型文本中提到该标签",
        source: "rule"
      });
    }
  }
  return dedupeTags(tags)
    .sort((left, right) => categoryPriority(tagIndex.byId.get(right.id)?.category) - categoryPriority(tagIndex.byId.get(left.id)?.category))
    .slice(0, maximumTags);
}

function createTagIndex(tags) {
  const byId = new Map();
  const byKey = new Map();
  for (const tag of tags) {
    byId.set(tag.id, tag);
    for (const token of [tag.id, tag.label, ...(tag.aliases || [])]) {
      if (!token) continue;
      byKey.set(normalizeKey(token), tag.id);
    }
  }
  return { tags, byId, byKey };
}

function resolveTagId(value, tagIndex) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (tagIndex.byId.has(text)) return text;
  const normalized = normalizeKey(text);
  if (tagIndex.byKey.has(normalized)) return tagIndex.byKey.get(normalized);

  const embeddedId = [...tagIndex.byId.keys()]
    .sort((left, right) => right.length - left.length)
    .find((id) => text.includes(id));
  if (embeddedId) return embeddedId;

  const embeddedLabel = [...tagIndex.byKey.entries()]
    .sort((left, right) => right[0].length - left[0].length)
    .find(([token]) => token.length >= 2 && normalized.includes(token));
  return embeddedLabel?.[1] || "";
}

function dedupeTags(tags) {
  const merged = new Map();
  for (const tag of tags) {
    const existing = merged.get(tag.id);
    if (!existing || tag.confidence > existing.confidence) merged.set(tag.id, tag);
  }
  return [...merged.values()];
}

function pickFirstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function normalizeKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[「」『』《》“”‘’"'`\s:_-]+/g, "");
}

function categoryPriority(category) {
  return {
    issue: 4,
    intent: 3,
    domain: 2,
    channel: 1
  }[category] || 0;
}

function throwTagPlannerError(message, rawModelText) {
  const error = new Error(message);
  if (rawModelText) error.rawModelText = rawModelText;
  throw error;
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function buildTagPlannerPayloadExtras(selection, tagPool, responseFormat) {
  const extras = {};
  if (selection.disableThinking === true) {
    extras.chat_template_kwargs = { enable_thinking: false };
  }
  if (responseFormat === "text") {
    extras.response_format = { type: "text" };
  }
  if (responseFormat === "json_schema") {
    extras.response_format = {
      type: "json_schema",
      json_schema: buildTagSelectionJsonSchema(tagPool)
    };
  }
  if (selection.reasoningEffort) {
    extras.reasoning_effort = selection.reasoningEffort;
  }
  return extras;
}

function buildTagSelectionJsonSchema(tagPool) {
  const tagIds = tagPool.map((tag) => tag.id).filter(Boolean);
  return {
    name: "infobridge_tag_selection",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["tags", "complexity", "summary"],
      properties: {
        tags: {
          type: "array",
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "confidence", "reason"],
            properties: {
              id: {
                type: "string",
                enum: tagIds
              },
              confidence: {
                type: "number",
                minimum: 0,
                maximum: 1
              },
              reason: {
                type: "string",
                maxLength: 100
              }
            }
          }
        },
        complexity: {
          type: "string",
          enum: ["simple", "complex"]
        },
        summary: {
          type: "string",
          maxLength: 160
        }
      }
    }
  };
}

function shouldRetryWithoutSchema(error) {
  return /response_format|json_schema|schema|400|unsupported|invalid|must be/i.test(String(error?.message || ""));
}
