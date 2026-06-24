# InfoBridge MVP

InfoBridge 是一个“社会资源问题代理”原型。它不是单纯的资源目录，而是把普通人的生活问题拆成可行动路径：谁可能管、先找谁、怎么问、怎么核验、下一步做什么。

## 运行

最简单的方式是双击：

```text
start-server.bat
```

脚本会优先使用系统 Node.js；如果系统没有配置 Node.js，会尝试使用 Codex 自带的 Node 运行环境。启动后保持窗口开启。

推荐通过本地代理打开页面，避免浏览器 CORS 限制：

```powershell
& "C:\Users\李哲楠\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" server.js
```

然后访问：

```text
http://127.0.0.1:4173
```

不要直接双击 `index.html` 作为主要运行方式。`file://` 页面请求模型服务时容易被浏览器跨域限制拦截。

项目不需要安装数据库服务或 npm 依赖。当前使用 Node 自带的 `node:sqlite`，要求 Node.js 22.5 或更高版本；现有 Codex Node 24 运行环境可以直接使用。

## 当前能力

- OpenAI-compatible 本地模型调用，默认目标：`http://192.168.153.1:1234`。
- 自动读取 `/v1/models`，在设置里用下拉菜单选择模型。
- 可配置 temperature、max tokens、请求超时、地图半径、API key。
- 大模型请求失败时可自动退回本地规则。
- 如果模型已经返回内容但不是 JSON，会显示“模型原文”诊断，不再误判为网络失败。
- 会话管理：新建、切换、重命名、删除、清空。
- 会话压缩：用大模型生成压缩上下文，失败时用本地摘要兜底。
- 记忆管理：可手动添加/删除长期记忆，并在同一会话分析时传给模型。
- 联网查找：通过 `server.js` 的 `/api/search` 获取网页线索，失败时返回可点击搜索链接。
- 地图查找：通过 `/api/map-search` 获取附近线索，失败时返回高德地图搜索链接。
- 内嵌地图：地图结果含经纬度时，会在页面中直接标出建议地点；无坐标时显示外部地图链接。
- SQLite 结构化资源库：启动时自动创建 `data/infobridge.sqlite`，无需安装数据库服务。
- 标签关联检索：直接标签、关联标签、精确关键词和 FTS5 中文模糊匹配共同计算相关度。
- 资源种子、标签大全和检索规则分别维护，修改后重启服务会自动同步数据库。

## 项目结构

```text
index.html                    页面结构
styles.css                    页面样式
app.js                        应用装配器：串起 UI、规则、AI、会话和工具
server.js                     本地静态服务和 API 代理
backend/resource-database.js  SQLite 建表、同步、标签扩展和加权检索
scripts/inspect-database.js   命令行检查数据库与检索结果

config/default-settings.json  默认设置
prompts/problem-agent.md      问题代理 prompt
prompts/session-compressor.md 会话压缩 prompt

data/resources.json           社会资源种子及其标签
data/tags.json                标签大全、别名和标签关系
data/tag-search-rules.json    标签抽取、关系倍率和相关度规则
data/patterns.json            本地规则匹配、触发词、地图查询词
data/infobridge.sqlite        自动生成的 SQLite 数据库，不提交 Git

src/config.js                 加载配置、数据和 prompt
src/rules.js                  本地规则推理
src/ai.js                     大模型请求、JSON 解析和诊断
src/external-tools.js         联网搜索和地图查找
src/map-view.js               内嵌地图渲染和 marker 标注
src/store.js                  会话、记忆、设置的本地存储
src/ui.js                     DOM 读取、渲染和事件绑定
src/utils.js                  通用工具函数
```

## 修改入口

默认设置改这里：

```text
config/default-settings.json
```

大模型行为和输出格式改这里：

```text
prompts/problem-agent.md
```

会话压缩逻辑改这里：

```text
prompts/session-compressor.md
```

本地规则、触发词、缺失信息判断、地图搜索词改这里：

```text
data/patterns.json
```

基础资源入口改这里：

```text
data/resources.json
```

标签名称、自然语言别名和标签之间的关系改这里：

```text
data/tags.json
```

标签提取规则、关系类型倍率、深度衰减和各项分值改这里：

```text
data/tag-search-rules.json
```

`resources.json` 可以增添或修改：

- `resources`：社会资源入口、精确标签、触发词、可帮助事项、核验方式和风险。
- `domains`：资源拥有的基础领域标签。
- `tags`：资源拥有的事项、意图和渠道标签。

修改这些 JSON 后重启 `server.js`。后端会比较种子数据哈希并自动重建索引，不需要手动执行 SQL。

后续可以按城市拆成：

```text
data/shanghai-xuhui.resources.json
data/shanghai-pudong.resources.json
```

## 运行逻辑

1. `app.js` 启动后通过 `src/config.js` 读取默认设置、资源图谱、规则配置和 prompt。
2. `src/store.js` 读取浏览器本地保存的会话、记忆和用户设置。
3. 用户输入问题后，`src/rules.js` 先做轻量问题拆解，识别问题域、意图和缺失信息。
4. 浏览器调用 `/api/resource-search`；后端从文本、用户群体和问题域提取直接标签。
5. 后端沿 `data/tags.json` 中的关系边扩展标签。关联权重会乘以边权重、关系类型倍率和深度衰减。
6. SQLite 用标签表、精确关键词和 FTS5 trigram 中文模糊索引召回候选资源。
7. 候选资源按“直接标签 + 关联标签 + 关键词 + 模糊文本”加权排序，并返回可解释原因。
8. `src/external-tools.js` 再调用联网搜索和地图接口，拿到外部线索。
9. `src/ai.js` 把会话摘要、记忆、SQLite 候选资源、外部线索和 prompt 一起发给本地模型。
10. 如果模型失败，SQLite 检索结果仍作为结构化兜底路径显示。
11. 如果地图结果包含 `lat/lon`，`src/map-view.js` 会在“不确定性和边界”下方标出建议地点。
12. 分析完成后，`src/store.js` 更新当前会话的 turns 和压缩摘要。

## 相关度计算

标签关系不是只用于扩大召回，也直接进入分数。关联标签的大致传播方式是：

```text
关联标签权重 =
起始标签权重 × 关系边权重 × 关系类型倍率 × 深度衰减
```

资源最终相关度由以下部分组成，各项权重都能在 `data/tag-search-rules.json` 修改：

```text
直接标签分 + 关联标签分 + 精确关键词分 + FTS5 模糊匹配分
```

可以在命令行检查某个问题的标签传播和资源得分：

```powershell
& "C:\Users\李哲楠\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" scripts\inspect-database.js "我想修改体育中考项目，应该找谁"
```

## 模型设置建议

- `API Base URL`：`http://192.168.153.1:1234`
- `Model`：从下拉菜单选择，例如 `qwen3.5-4b-uncensored-hauhaucs-aggressive`
- `请求通道`：保持“自动选择”或“本地代理”
- `Timeout 秒`：本地小模型慢时可调到 180-300
- `Max tokens`：如果模型生成太长，可调低到 900-1400

## 为什么需要代理

浏览器页面直接请求 `http://192.168.153.1:1234` 时可能被 CORS 拦截。现在页面请求同源接口：

```text
http://127.0.0.1:4173/api/chat/completions
```

再由 Node 代理转发到模型服务。Node 不受浏览器 CORS 限制。

## 下一步

- 把联网搜索结果做成“来源卡片 + 可信度 + 更新时间”。
- 加入用户反馈：电话有效/无效、已变更、无法联系。
- 按城市/群体拆分资源包。
- 增加真正的 RAG 索引，把政务网页、PDF、社区公告切片入库。
