const path = require("path");
const { ResourceDatabase } = require("../backend/resource-database");

const root = path.resolve(__dirname, "..");
const database = new ResourceDatabase({
  databasePath: path.join(root, "data", "infobridge.sqlite"),
  resourcesPath: path.join(root, "data", "resources.json"),
  tagsPath: path.join(root, "data", "tags.json"),
  rulesPath: path.join(root, "data", "tag-search-rules.json")
});

const query = process.argv.slice(2).join(" ") || "我在徐汇区想修改体育中考项目，应该找谁？";
const result = database.search({
  problem: query,
  place: "上海市徐汇区",
  selectedGroup: "auto",
  domains: []
});

console.log(JSON.stringify({ stats: database.getStats(), query, result }, null, 2));
