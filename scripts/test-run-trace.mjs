import assert from "node:assert/strict";
import { maskContacts, startTrace, updateTrace } from "../src/run-trace.mjs";

const labels = { tagCatalog: { tags: [{ id: "sports", label: "体育考试" }] } };
const start = () => startTrace({
  runId: "test",
  payload: {
    input: { problem: "想改体育中考项目" },
    settings: { tagSearchMode: "auto", analysisMode: "llm-first", apiKey: "example-private-key" }
  }
}, 1000);
const send = (run, event, payload = {}) => updateTrace(run, { event, payload }, labels, 1250);

const offline = start();
send(offline, "llm.analysis.request_prepared", { supplement: true });
send(offline, "llm.analysis.error", { error: "未加载" });
send(offline, "analysis.end", { step: "核实选项规定" });
assert.equal(offline.requests, 0);
assert.equal(offline.state, "完成，有回退");
assert.match(offline.steps[0].summary, /未发送/);
assert.doesNotMatch(JSON.stringify(offline), /example-private-key/);

const active = start();
send(active, "llm.tag_selection.request");
send(active, "llm.tag_selection.sent", { format: "json_schema", limit: 600 });
send(active, "llm.tag_selection.sent", { format: "text", limit: 600 });
send(active, "llm.tag_selection.output", {
  tags: [{ id: "sports", confidence: 0.62, source: "rule" }], parseWarning: "使用文本识别"
});
assert.match(active.steps[0].fields["标签结果"], /体育考试 · 文本规则 · 62%/);
assert.match(active.steps[0].fields["请求 2"], /text/);
send(active, "resource.retrieval.result", {
  results: [{ name: "区教育局", guide: "sportsExamChange", score: 92 }],
  matchedTags: [{ label: "体育考试", terms: ["体育中考"], weight: 1 }]
});
assert.match(active.steps[1].fields["命中词"], /体育中考.*体育考试/);
assert.match(active.steps[1].fields["排序依据"], /专属入口优先/);
send(active, "llm.analysis.request_prepared", { supplement: true });
send(active, "llm.analysis.sent", { model: "demo" });
send(active, "guide.stage", { label: "伤病", step: "问缓考" });
send(active, "llm.analysis.raw_output", { rawModelText: "检索词" });
send(active, "analysis.end", { step: "问缓考" });
assert.equal(active.steps[2].raw, "检索词");
assert.equal(active.steps[3].summary, "问缓考");
assert.equal(active.requests, 3);
assert.equal(active.elapsed, 250);
assert.ok(!active.steps.some((step) => step.state === "进行中"));
const firstChecklist = send(active, "guide.checklist.start", { id: 1, stage: "尚未确认" });
send(active, "guide.checklist.sent", { id: 1, model: "demo" });
send(active, "guide.checklist.cancel", { id: 1 });
const secondChecklist = send(active, "guide.checklist.start", { id: 2, stage: "因伤病无法参加" });
send(active, "guide.checklist.done", { id: 1, generated: true, checklist: ["过期回复"] });
send(active, "guide.checklist.sent", { id: 2, model: "demo" });
send(active, "guide.checklist.done", { id: 2, generated: true, checklist: ["原考试安排、已有诊疗记录"] });
assert.equal(firstChecklist.state, "中断");
assert.equal(secondChecklist.state, "完成");
assert.equal(secondChecklist.fields["准备项"], "原考试安排、已有诊疗记录");
assert.equal(active.requests, 5);

const interrupted = start();
send(interrupted, "external_context.start", { searches: ["网页"], queries: [] });
send(interrupted, "analysis.cancelled");
send(interrupted, "analysis.end", { step: "迟到的回复" });
assert.equal(interrupted.state, "已中断");
assert.equal(interrupted.steps.length, 1);
assert.equal(maskContacts("021-12345678 13911112222 a@example.com"), "[电话] [电话] [邮箱]");
console.log("run-trace tests passed");
