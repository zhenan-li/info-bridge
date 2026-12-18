const assert = require("assert");
const path = require("path");
const { ResourceDatabase } = require("../backend/resource-database");

const root = path.resolve(__dirname, "..");
const database = new ResourceDatabase({
  databasePath: ":memory:",
  resourcesPath: path.join(root, "data", "resources.json"),
  tagsPath: path.join(root, "data", "tags.json"),
  rulesPath: path.join(root, "data", "tag-search-rules.json")
});

const cases = [
  {
    problem: "我在徐汇区想修改体育中考项目，应该找谁",
    domains: ["student", "education", "exam"],
    expectedTop: "xuhui-sports-exam-change"
  },
  {
    problem: "附近有没有残疾人辅具补贴和康复服务",
    domains: ["disabled", "assistive", "rehab"],
    expectedTop: "disabled-federation"
  },
  {
    problem: "公司拖欠我的工资，我要去哪里处理",
    domains: ["worker", "employment", "legal"],
    expectedTop: "labor-channel"
  }
];

const original = "我想改上海徐汇区的体育中考项目，学校不知道流程，我需要找到真正管这个事情的部门。";
for (const tagMode of ["rules", "combined", "llm"]) {
  const result = database.search({
    problem: original,
    tagMode,
    providedTags: [{ id: "issue.sports-exam", confidence: 0.94 }]
  });
  const guide = result.results[0];
  assert.equal(guide.guide, "sportsExamChange");
  if (tagMode !== "llm") {
    assert.ok(result.matchedTags.some((tag) => tag.terms.includes("体育中考")));
  }
  const source = guide.sources.find((item) => item.evidence.type === "exam");
  assert.deepEqual(source.contacts.map((phone) => phone.value), ["021-64410010", "021-54894733"]);
  assert.ok(source.evidence.extracts.some(([, text]) => text.includes("确认上交")));
  assert.ok(!guide.sources.some((s) => s.contacts.some((c) => /64380853|54361441/.test(c.value))));
}

for (const [problem, place] of [
  ["中考体育项目能改吗", "上海浦东新区"],
  ["我住徐汇，孩子学籍在闵行，中考体育能换项目吗", "上海徐汇"],
  ["在徐汇中考体育成绩复核找谁", ""],
  ["如何修改体育中考的考试时间", "上海徐汇"],
  ["体育中考项目怎么评分", "上海徐汇"],
  ["想修改中考志愿", "徐汇"],
  ["体育中考想换项目", ""]
]) {
  const result = database.search({ problem, place, providedTags: [{id: "issue.sports-exam"}], tagMode: "combined" });
  assert.ok(!result.results.some((r) => r.guide), problem + " " + place);
}
assert.equal(database.search({problem: "想改体育中考项目"}).needsDistrict, true);
assert.equal(database.search({problem: "我想改体育中考项目，区教育局电话是多少", place: "上海市"}).needsDistrict, true);
assert.equal(database.search({problem: "我住浦东，学籍在徐汇，想改体育中考项目"}).results[0].guide, "sportsExamChange");
assert.equal(database.search({problem: "我住浦东，学籍在徐汇，想改体育中考项目", place: "上海浦东"}).results[0].guide, "sportsExamChange");

for (const testCase of cases) {
  const result = database.search({
    problem: testCase.problem,
    place: "上海市徐汇区",
    selectedGroup: "auto",
    domains: testCase.domains
  });
  assert.equal(result.results[0]?.id, testCase.expectedTop, testCase.problem);
}

const relationResult = database.search({
  problem: "体育中考项目应该找谁",
  place: "上海市徐汇区",
  selectedGroup: "auto",
  domains: []
});
const educationTag = relationResult.expandedTags.find((tag) => tag.id === "education");
assert.ok(educationTag, "体育中考应沿标签关系扩展到教育管理");
assert.ok(educationTag.weight > 0.8 && educationTag.weight < 1, "关联权重应参与传播并产生衰减");
assert.match(
  relationResult.results[0].reasons.join(" "),
  /关联标签：教育管理.*权重/,
  "结果应解释关联标签及其传播权重"
);

const llmOnlyResult = database.search({
  problem: "单位一直没有把报酬打给我",
  place: "上海市徐汇区",
  selectedGroup: "auto",
  domains: ["general"],
  tagMode: "llm",
  providedTags: [
    { id: "issue.wage-arrears", confidence: 0.94, reason: "语义上属于拖欠工资" },
    { id: "intent.rights-protection", confidence: 0.82, reason: "用户希望追讨报酬" }
  ]
});
assert.equal(llmOnlyResult.results[0]?.id, "labor-channel", "纯 LLM 标签应召回劳动处理渠道");
assert.ok(
  llmOnlyResult.matchedTags.every((tag) => tag.sources.includes("llm") || tag.sources.includes("fallback")),
  "纯 LLM 模式不应混入规则、别名或本地问题域标签"
);

const combinedResult = database.search({
  problem: "体育中考项目应该找谁",
  place: "上海市徐汇区",
  selectedGroup: "auto",
  domains: ["student", "education", "exam"],
  tagMode: "combined",
  providedTags: [
    { id: "issue.sports-exam", confidence: 0.97, reason: "模型确认属于体育中考" }
  ]
});
const combinedSportsTag = combinedResult.matchedTags.find((tag) => tag.id === "issue.sports-exam");
assert.ok(combinedSportsTag.sources.includes("llm"), "合并模式应保留 LLM 标签来源");
assert.ok(
  combinedSportsTag.sources.includes("rule") || combinedSportsTag.sources.includes("alias"),
  "合并模式应保留规则标签来源"
);

console.log("resource-database tests passed");
