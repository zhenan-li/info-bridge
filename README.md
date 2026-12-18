# InfoBridge

## 信息可及性 · Access to Information

我希望每个人在遇到困难时，都能找到并用上自己需要的社会资源。

**你只需要说清楚自己遇到了什么困难。至于资源在哪里、怎么找、该联系谁，就让技术来帮忙。**

「我想改体育中考项目，该找谁？」学生不必先弄懂教育局的科室分工。InfoBridge 的目标是根据学生所在的地区和申报进度，给出有官方出处的咨询电话和一句可以直接照着问的话。

I want everyone facing a difficulty to be able to find and use the public and community services that can help them.

**Describe the problem in your own words. Let technology help you find what support is available, where to get it, and whom to contact.**

A student asking “Who can I talk to about changing my PE exam event?” shouldn't have to learn how the local education bureau is organized. InfoBridge aims to use the student's district and registration status to find an official contact number and suggest a clear question for that first call.

InfoBridge is a local-first prototype for turning everyday public-service problems into actionable resource paths.

It combines structured local data, rule-based analysis, optional OpenAI-compatible model calls, web search, map search, session memory, and concrete next steps. It is designed to help users identify possible public-service entry points, prepare better questions, and verify information instead of relying on vague search results.

## Highlights

- Lightweight local web app
- OpenAI-compatible model endpoint support
- Local fallback when model calls fail
- Session management and editable memory
- SQLite-backed resource database
- Tag relations for resource retrieval
- Web-search and map-search helpers
- Embedded map markers when coordinates are available
- Externalized prompts, data, and retrieval rules

## Quick Start

### Requirements

- Node.js 22.5 or newer
- A browser
- Optional: an OpenAI-compatible model endpoint

### Run

```bash
npm start
```

On Windows, you can also run:

```text
start-server.bat
```

Then open:

```text
http://127.0.0.1:4173
```

Do not open `index.html` directly as the main workflow. The app is intended to run through the local server so browser CORS restrictions do not block model requests.

## Model Setup

In the app settings panel, configure:

- API base URL, for example `http://127.0.0.1:1234`
- model name
- API key, if required
- timeout, max tokens, and temperature

The backend proxies browser requests through local endpoints such as:

```text
/api/chat/completions
/api/models
```

This keeps browser requests same-origin and avoids direct CORS failures.

## Project Structure

```text
index.html                    App markup
styles.css                    App styles
app.js                        Main orchestration
server.js                     Static server and API proxy
start-server.bat              Windows helper script

backend/resource-database.js  SQLite schema, seed sync, tag expansion, scoring

config/default-settings.json  Default app settings

data/resources.json           Seed resource entries
data/tags.json                Tag catalog, aliases, and relations
data/tag-search-rules.json    Retrieval weights and extraction rules
data/patterns.json            Local analysis and map-query patterns

prompts/problem-agent.md      Problem-solving prompt
prompts/session-compressor.md Session compression prompt

src/ai.js                     Model calls, JSON parsing, normalization
src/config.js                 Config and prompt loading
src/external-tools.js         Web and map tool calls
src/map-view.js               Embedded map rendering
src/rules.js                  Local rule-based analysis
src/store.js                  Local sessions, memory, settings
src/ui.js                     DOM rendering and event handling
src/utils.js                  Shared utilities

scripts/inspect-database.js   CLI database inspection helper
scripts/test-resource-database.js
```

## Configuration

Most behavior is editable outside application code:

- `config/default-settings.json`: default endpoint, model, search switches, timeouts
- `prompts/problem-agent.md`: solution-generation instructions
- `prompts/session-compressor.md`: session-compression instructions
- `data/tags.json`: tag catalog, aliases, and relations
- `data/resources.json`: seed resources
- `data/tag-search-rules.json`: retrieval weights and extraction rules
- `data/patterns.json`: local rule patterns and map-search terms

After editing data files, restart the server. The SQLite database is rebuilt automatically when seed data changes.

## How It Works

1. The user enters a concrete problem, location, and optional group.
2. Local rules identify rough domains, intent, urgency, missing facts, and candidate paths.
3. The browser calls `/api/resource-search`.
4. The backend extracts tags, expands related tags, and retrieves candidate resources from SQLite.
5. Resources are scored using direct tags, related tags, exact keywords, and FTS5 fuzzy matching.
6. Optional web and map searches gather external clues.
7. If model analysis is enabled, the LLM organizes candidate resources and external clues into paths, steps, questions, and search queries.
8. If the model call fails, the structured local retrieval result remains available as a fallback.

## Testing

```bash
npm test
```

Inspect a resource search manually:

```bash
node scripts/inspect-database.js "I need to find the department responsible for a public-service issue"
```

## Roadmap

- source credibility and freshness scoring
- user feedback on whether suggested paths worked
- evaluation datasets for regression testing
- city-specific resource packs
- extraction from official pages, PDFs, and community notices
- optional RAG layer for larger document collections

## Status

InfoBridge is an experimental prototype. Treat outputs as navigation assistance, not authoritative legal, medical, or policy advice. Always verify details through official or primary sources.
