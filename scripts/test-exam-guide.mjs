import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createExamGuide, examAdvice, formatPhone } from "../src/exam-guide.mjs";
import { evaluateRuleRetrieval } from "../src/tag-planner-policy.mjs";
import { pickGuideChecklist } from "../src/checklist.mjs";

const data = (name) => JSON.parse(readFileSync(new URL("../data/" + name, import.meta.url), "utf8"));
const patterns = data("patterns.json").sportsExamChange;
const resource = data("resources.json").resources.find((entry) => entry.id === "xuhui-sports-exam-change");
const exam = { ...resource, region: resource.scope.name };
const now = new Date("2026-12-17T08:00:00Z");
function plan(text, source = exam, date = now) {
  const guide = createExamGuide(text, source, patterns, date);
  return examAdvice(guide, guide.stageId);
}

const question = "我在徐汇，想改体育中考项目";
const initial = plan(question + "，学校不知道流程。");
assert.equal(initial.stageId, "unknown");
assert.equal(initial.phone.value, "021-64410010");
assert.equal(initial.phone.type, "consultation");
assert.match(initial.rule, /无特殊情况.*通常按原申报执行.*徐汇区教育局.*确认/);
assert.doesNotMatch(initial.rule, /不得更改|无法更改|一定能改/);
assert.match(initial.steps[0], /徐汇区教育局体育考试咨询电话/);
assert.match(initial.ask, /哪一步算正式选定/);
assert.match(initial.ask, /调整或核查/);
assert.match(initial.steps[1], /021-54894733/);
for (const content of [initial.rule, initial.ask, ...initial.steps]) {
  assert.ok(!initial.takeawayChecklist.join("\n").includes(content));
}
assert.doesNotMatch(initial.takeawayChecklist.join("\n"), /电话|转接|拨打/);
assert.deepEqual(pickGuideChecklist([
  "已经签字的申报表（如有）",
  "已经签字的申报表(如有)。",
  initial.steps[0],
  "转接负责科室",
  "电话：021-64410010",
  "必须提交身份证",
  "可以直接换项",
  "测试密钥 abc-placeholder",
  "原选项目和希望更换的项目"
], initial, "abc-placeholder"), ["已经签字的申报表（如有）", "原选项目和希望更换的项目"]);
assert.equal(plan("中招报名已经确认，" + question).stageId, "unknown");
assert.equal(plan(question + "，报过名了").stageId, "unknown");
assert.equal(plan(question + "，还没有确认").stageId, "draft");
assert.equal(plan(question + "，申报表已交").stageId, "confirmed");
assert.match(plan(question + "，申报表已交").ask, /是否有调整或核查流程/);
assert.equal(plan(question + "，我已签字，学校还没上报").stageId, "confirmed");
assert.equal(plan(question + "，确认上交了，学校还没提交").stageId, "confirmed");
assert.equal(plan(question + "，我是返沪生").phone.value, "021-54361041");
const mismatch = plan(question + "，已经确认上交，但系统录错了");
assert.equal(mismatch.stageId, "mismatch");
assert.match(mismatch.steps[0], /学校.*申报表原件与系统记录/);
const injury = plan(question + "，签过字但现在受伤了");
assert.equal(injury.stageId, "injury");
assert.match(injury.ask, /书面缓考申请/);

for (const next of [
  plan("2027届" + question),
  plan("明年" + question),
  plan(question, exam, new Date("2026-12-31T16:01:00Z"))
]) {
  assert.match(next.rule, /通常按原申报执行.*待核实/);
  assert.equal(formatPhone(next.phone), "021-64872222 转 1011");
  assert.equal(next.phone.type, "referral");
  assert.doesNotMatch(next.takeawayChecklist.join(""), /64410010|54894733|54361041/);
}
assert.doesNotMatch(plan("2030年" + question).rule, /按原申报执行/);
const stale = { ...exam, sources: exam.sources.map((source) => ({ ...source, status: "stale" })) };
const unverified = plan(question, stale);
assert.ok(!unverified.phone);
assert.match(unverified.rule, /待核实/);
assert.doesNotMatch(unverified.takeawayChecklist.join(""), /021-|按原申报执行/);
for (const retrieval of [{ needsDistrict: true }, { results: [{ guide: "sportsExamChange" }] }]) {
  const decision = evaluateRuleRetrieval(question, retrieval, { automaticTrigger: { lowTopScore: 100 } });
  assert.equal(decision.useLlm, false);
}
console.log("exam-guide tests passed");
