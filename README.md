# InfoBridge

InfoBridge is a local-first prototype for turning everyday public-service problems into actionable resource paths.

It combines structured resource retrieval, rule-based tag matching, optional LLM-assisted tag selection, web search, map search, session memory, and checklist-style next steps. The goal is not to replace official channels, but to help people find the right entry point, ask better questions, and verify information more systematically.

## Why It Exists

Many public and nonprofit resources already exist, but they are hard to discover when a person only has a small, concrete problem:

- Which department actually handles this?
- Is this a policy issue, a legal issue, or a community-service issue?
- What should I ask first?
- How do I avoid being bounced between offices?
- What evidence should I keep?

InfoBridge treats those questions as a routing problem. It maps a user story to structured tags, searches a local resource database, expands related tags, gathers external clues, and produces a practical action plan.

## Features

- Local web app served by a small Node.js server
- OpenAI-compatible model support for local or remote LLM endpoints
- Model list discovery via `/v1/models`
- Three database tag-selection modes:
  - rules only
  - LLM only
  - automatic rule-first with LLM supplementation
- JSON Schema constrained tag selection with text fallback
- SQLite-backed resource database with tag relations
- Weighted retrieval using direct tags, related tags, keywords, and FTS5 text search
- Web search and map search through the local backend
- Embedded map markers when coordinates are available
- Session management, compressed context, and editable memory
- Takeaway checklist for concrete follow-up actions
- Debug JSONL logs for tracing requests, model output, parsing, and final rendering
- Externalized prompts, settings, tag rules, and seed data

## Quick Start

### Requirements

- Node.js 22.5 or newer
- A browser
- Optional: an OpenAI-compatible model server, such as a local model runner or hosted API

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

Avoid opening `index.html` directly. The app is designed to run through the local server so browser CORS restrictions do not block model requests.

## Model Setup

The app talks to OpenAI-compatible endpoints. In the UI settings panel, configure:

- API base URL, for example `http://127.0.0.1:1234`
- model name, preferably selected from the model dropdown
- API key, if your endpoint requires one
- timeout and max tokens

The backend proxies browser requests through:

```text
/api/chat/completions
/api/models
```

This keeps the browser on the same origin and avoids direct CORS failures.

## How It Works

1. The user enters a concrete problem, location, and optional group.
2. Local rules perform a first-pass analysis: group, domain, intent, urgency, missing facts, and candidate paths.
3. The database tag selector runs in one of three modes: rules only, LLM only, or automatic.
4. In automatic mode, rules run first. The LLM is called only when rule confidence is weak, ambiguity is high, or the problem appears complex.
5. The LLM tag selector can only choose tags from `data/tags.json`. It cannot invent new tags.
6. The backend expands tags through weighted tag relations.
7. SQLite retrieves and scores candidate resources using tags, related tags, exact keywords, and FTS5 fuzzy text search.
8. Optional web and map searches gather external clues.
9. The solution agent can organize the retrieved context into paths, steps, questions, search queries, and a takeaway checklist.
10. Debug logs record the analysis path and model outputs for inspection.

## Project Structure

```text
index.html                    App markup
styles.css                    App styles
app.js                        Main orchestration
server.js                     Static server, API proxy, search and logging endpoints
start-server.bat              Windows helper script

backend/resource-database.js  SQLite schema, seed sync, tag expansion, scoring

config/default-settings.json  Default app settings
config/tag-planner.json       Tag selector thresholds and model-output limits

data/resources.json           Seed resource entries
data/tags.json                Tag catalog, aliases, and tag relations
data/tag-search-rules.json    Retrieval weights, extraction rules, relation multipliers
data/patterns.json            Local analysis patterns and map-query rules

prompts/problem-agent.md      Problem-solving prompt
prompts/session-compressor.md Session compression prompt
prompts/tag-selector.md       Constrained tag-selection prompt

src/ai.js                     Model calls, JSON parsing, normalization
src/config.js                 Config and prompt loading
src/debug-log.js              Client-side analysis logging
src/external-tools.js         Web and map tool calls
src/map-view.js               Embedded map rendering
src/rules.js                  Local rule-based analysis
src/store.js                  Local sessions, memory, settings
src/tag-planner.mjs           LLM tag selection and schema construction
src/tag-planner-policy.mjs    Automatic-mode trigger policy
src/ui.js                     DOM rendering and event handling
src/utils.js                  Shared utilities

scripts/inspect-database.js   CLI database inspection helper
scripts/test-resource-database.js
scripts/test-tag-planner.mjs
```

## Configuration

Most behavior is intentionally editable outside application code:

- `config/default-settings.json`: default endpoint, model, search switches, timeouts
- `config/tag-planner.json`: automatic trigger thresholds, tag-selection limits, fallback behavior
- `prompts/tag-selector.md`: LLM tag-selection instructions
- `prompts/problem-agent.md`: solution-generation instructions
- `data/tags.json`: tag catalog, aliases, and relations
- `data/resources.json`: resource seed data
- `data/tag-search-rules.json`: retrieval weights and tag extraction rules
- `data/patterns.json`: local rule patterns and map-search terms

After editing data files, restart the server. The SQLite database is rebuilt automatically when seed data changes.

## Debug Logs

Analysis logs are written to:

```text
logs/infobridge-debug.jsonl
```

Each line is one JSON event. Logs include:

- user input and selected settings
- rule-based initial analysis
- tag-selection requests and outputs
- proxied LLM request and response metadata
- raw model output
- parsed and normalized final output
- retrieval and external-search summaries

Sensitive keys such as API keys and authorization tokens are redacted. Logs can still contain user-entered problem text, so treat them as local debugging artifacts.

## Testing

For changes to crawlers, resource data, retrieval, prompts, or the UI, use the [first-step acceptance criteria](AGENTS.md).

```bash
npm test
```

Inspect a database search manually:

```bash
node scripts/inspect-database.js "I need to find the department responsible for a public-service issue"
```

## Roadmap

- richer source credibility scoring
- user feedback on whether a path worked
- evaluation datasets for regression testing
- city-specific resource packs
- better extraction from official pages, PDFs, and community notices
- optional vector/RAG layer for large-scale document collections

## Status

InfoBridge is an experimental prototype. Recommendations should be treated as navigation assistance, not authoritative legal, medical, or policy advice. Always verify details through official or primary sources.
