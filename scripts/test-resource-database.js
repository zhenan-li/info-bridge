const assert = require("assert");
const path = require("path");
const { ResourceDatabase } = require("../backend/resource-database");

const root = path.resolve(__dirname, "..");
const database = new ResourceDatabase({
  databasePath: path.join(root, "data", "infobridge.sqlite"),
  resourcesPath: path.join(root, "data", "resources.json"),
  tagsPath: path.join(root, "data", "tags.json"),
  rulesPath: path.join(root, "data", "tag-search-rules.json")
});

const cases = [
  {
    problem: "我在徐汇区想修改体育中考项目，应该找谁",
    domains: ["student", "education", "exam"],
    expectedTop: "education-bureau"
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

console.log("resource-database tests passed");
