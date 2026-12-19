import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateRuleRetrieval } from "../src/tag-planner-policy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plannerConfig = JSON.parse(fs.readFileSync(path.join(root, "config", "tag-planner.json"), "utf8"));

const strongDecision = evaluateRuleRetrieval("我想修改体育中考项目，应该找谁", {
  diagnostics: {
    specificTagCount: 3,
    resultCount: 4,
    topScore: 96,
    scoreGap: 38
  }
}, plannerConfig);
assert.equal(strongDecision.useLlm, false, "明确而高分的规则匹配不应调用 LLM");

const weakDecision = evaluateRuleRetrieval("单位一直没有把应得的那笔钱打给我", {
  diagnostics: {
    specificTagCount: 0,
    resultCount: 2,
    topScore: 24,
    scoreGap: 2
  }
}, plannerConfig);
assert.equal(weakDecision.useLlm, true, "没有具体标签且候选偏弱时应调用 LLM");
assert.ok(weakDecision.reasons.length >= 2, "自动模式应提供可解释的触发原因");

const complexDecision = evaluateRuleRetrieval(
  "我既想申请辅具补贴，又需要找附近康复训练，同时还想知道无障碍改造应该去哪里办理。",
  {
    diagnostics: {
      specificTagCount: 3,
      resultCount: 5,
      topScore: 88,
      scoreGap: 20
    }
  },
  plannerConfig
);
assert.equal(complexDecision.useLlm, true, "明显包含多个并列事项时应调用 LLM");
assert.ok(
  complexDecision.reasons.some((reason) => reason.includes("多个并列事项")),
  "复杂问题应标明触发原因"
);

console.log("tag-planner tests passed");
