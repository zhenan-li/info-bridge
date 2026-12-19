const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

class ResourceDatabase {
  constructor({ databasePath, resourcesPath, tagsPath, rulesPath }) {
    this.databasePath = databasePath;
    this.resourcesPath = resourcesPath;
    this.tagsPath = tagsPath;
    this.rulesPath = rulesPath;
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.createSchema();
    this.syncSeedData();
    this.loadCaches();
  }

  createSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS tag_aliases (
        tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        alias TEXT NOT NULL,
        normalized_alias TEXT NOT NULL,
        PRIMARY KEY (tag_id, normalized_alias)
      );

      CREATE TABLE IF NOT EXISTS tag_relations (
        source_tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        target_tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        relation_type TEXT NOT NULL,
        weight REAL NOT NULL CHECK (weight >= 0 AND weight <= 1),
        PRIMARY KEY (source_tag_id, target_tag_id, relation_type)
      );

      CREATE TABLE IF NOT EXISTS resources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        actor TEXT NOT NULL,
        verify TEXT NOT NULL,
        risk TEXT NOT NULL,
        resource_type TEXT NOT NULL DEFAULT 'pathway',
        authority_level TEXT NOT NULL DEFAULT 'unspecified',
        status TEXT NOT NULL DEFAULT 'active',
        search_text TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS resource_capabilities (
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        capability TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        PRIMARY KEY (resource_id, sort_order)
      );

      CREATE TABLE IF NOT EXISTS resource_keywords (
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        keyword TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1,
        PRIMARY KEY (resource_id, keyword)
      );

      CREATE TABLE IF NOT EXISTS resource_tags (
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        weight REAL NOT NULL DEFAULT 1 CHECK (weight >= 0 AND weight <= 1),
        role TEXT NOT NULL DEFAULT 'topic',
        PRIMARY KEY (resource_id, tag_id)
      );

      CREATE TABLE IF NOT EXISTS resource_jurisdictions (
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        region_code TEXT NOT NULL,
        region_name TEXT NOT NULL,
        scope_type TEXT NOT NULL DEFAULT 'service',
        PRIMARY KEY (resource_id, region_code, scope_type)
      );

      CREATE TABLE IF NOT EXISTS resource_contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        contact_type TEXT NOT NULL,
        value TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        verified_at TEXT
      );

      CREATE TABLE IF NOT EXISTS resource_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        publisher TEXT NOT NULL DEFAULT '',
        published_at TEXT,
        verified_at TEXT,
        status TEXT NOT NULL DEFAULT 'unverified'
      );

      CREATE INDEX IF NOT EXISTS idx_tag_aliases_normalized ON tag_aliases(normalized_alias);
      CREATE INDEX IF NOT EXISTS idx_tag_relations_source ON tag_relations(source_tag_id);
      CREATE INDEX IF NOT EXISTS idx_resource_tags_tag ON resource_tags(tag_id, resource_id);
      CREATE INDEX IF NOT EXISTS idx_resource_keywords_keyword ON resource_keywords(keyword);
      CREATE INDEX IF NOT EXISTS idx_resource_jurisdictions_region ON resource_jurisdictions(region_code);

      CREATE VIRTUAL TABLE IF NOT EXISTS resource_fts USING fts5(
        resource_id UNINDEXED,
        name,
        search_text,
        tokenize = 'trigram'
      );
    `);

    // Earlier databases already have these tables but no link from a phone to its evidence.
    const columns = (table) => this.db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    const contactColumns = columns("resource_contacts");
    if (!contactColumns.includes("source_id")) {
      this.db.exec("ALTER TABLE resource_contacts ADD COLUMN source_id INTEGER REFERENCES resource_sources(id) ON DELETE CASCADE");
    }
    if (!contactColumns.includes("extension")) {
      this.db.exec("ALTER TABLE resource_contacts ADD COLUMN extension TEXT");
    }
    if (!columns("resource_sources").includes("evidence")) {
      this.db.exec("ALTER TABLE resource_sources ADD COLUMN evidence TEXT");
    }
  }

  syncSeedData() {
    const resourcesText = fs.readFileSync(this.resourcesPath, "utf8");
    const tagsText = fs.readFileSync(this.tagsPath, "utf8");
    const rulesText = fs.readFileSync(this.rulesPath, "utf8");
    const seedHash = crypto.createHash("sha256").update("sources-v1").update(resourcesText).update(tagsText).update(rulesText).digest("hex");
    const existingHash = this.db.prepare("SELECT value FROM metadata WHERE key = 'seed_hash'").get()?.value;

    this.resourcesSeed = JSON.parse(resourcesText);
    this.tagCatalog = JSON.parse(tagsText);
    this.searchRules = JSON.parse(rulesText);
    if (existingHash === seedHash) return;

    const knownTags = new Set((this.tagCatalog.tags || []).map((tag) => tag.id));
    const now = new Date().toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(`
        DELETE FROM resource_sources;
        DELETE FROM resource_contacts;
        DELETE FROM resource_jurisdictions;
        DELETE FROM resource_tags;
        DELETE FROM resource_keywords;
        DELETE FROM resource_capabilities;
        DELETE FROM resource_fts;
        DELETE FROM resources;
        DELETE FROM tag_relations;
        DELETE FROM tag_aliases;
        DELETE FROM tags;
      `);

      const insertTag = this.db.prepare(
        "INSERT INTO tags (id, label, category, description) VALUES (?, ?, ?, ?)"
      );
      const insertAlias = this.db.prepare(
        "INSERT OR IGNORE INTO tag_aliases (tag_id, alias, normalized_alias) VALUES (?, ?, ?)"
      );
      for (const tag of this.tagCatalog.tags || []) {
        insertTag.run(tag.id, tag.label, tag.category, tag.description || "");
        const aliases = new Set([tag.label, ...(tag.aliases || [])]);
        for (const alias of aliases) insertAlias.run(tag.id, alias, normalizeText(alias));
      }

      const insertRelation = this.db.prepare(
        "INSERT INTO tag_relations (source_tag_id, target_tag_id, relation_type, weight) VALUES (?, ?, ?, ?)"
      );
      for (const relation of this.tagCatalog.relations || []) {
        assertKnownTag(knownTags, relation.from);
        assertKnownTag(knownTags, relation.to);
        insertRelation.run(relation.from, relation.to, relation.type, clamp01(relation.weight));
      }

      const insertResource = this.db.prepare(`
        INSERT INTO resources (
          id, name, actor, verify, risk, resource_type, authority_level, status, search_text, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertCapability = this.db.prepare(
        "INSERT INTO resource_capabilities (resource_id, capability, sort_order) VALUES (?, ?, ?)"
      );
      const insertKeyword = this.db.prepare(
        "INSERT INTO resource_keywords (resource_id, keyword, weight) VALUES (?, ?, ?)"
      );
      const insertResourceTag = this.db.prepare(
        "INSERT INTO resource_tags (resource_id, tag_id, weight, role) VALUES (?, ?, ?, ?)"
      );
      const insertResourceFts = this.db.prepare(
        "INSERT INTO resource_fts (resource_id, name, search_text) VALUES (?, ?, ?)"
      );
      const insertRegion = this.db.prepare(
        "INSERT INTO resource_jurisdictions (resource_id, region_code, region_name) VALUES (?, ?, ?)"
      );
      const insertSource = this.db.prepare(`
        INSERT INTO resource_sources (resource_id, title, url, publisher, published_at, verified_at, status, evidence)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertContact = this.db.prepare(`
        INSERT INTO resource_contacts (resource_id, source_id, contact_type, value, extension, label, verified_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      for (const resource of this.resourcesSeed.resources || []) {
        const capabilities = resource.canHelp || [];
        const keywords = [...new Set(resource.triggers || [])];
        const assignedTags = [
          ...(resource.domains || []).map((id) => ({ id, weight: 1, role: "domain" })),
          ...(resource.tags || []).map(normalizeResourceTag)
        ];
        const searchText = [
          resource.name,
          resource.actor,
          resource.verify,
          resource.risk,
          ...capabilities,
          ...keywords
        ].join(" ");

        insertResource.run(
          resource.id,
          resource.name,
          resource.actor,
          resource.verify,
          resource.risk,
          resource.resourceType || "pathway",
          resource.authorityLevel || "unspecified",
          resource.status || "active",
          normalizeText(searchText),
          resource.updatedAt || now
        );
        insertResourceFts.run(resource.id, resource.name, searchText);
        if (resource.scope) insertRegion.run(resource.id, resource.scope.code, resource.scope.name);
        for (const source of resource.sources || []) {
          const { lastInsertRowid } = insertSource.run(
            resource.id, source.title, source.url, source.publisher, source.publishedAt || null,
            source.verifiedAt || null, source.status || "unverified", JSON.stringify(source.evidence || {})
          );
          for (const contact of source.contacts || []) {
            insertContact.run(
              resource.id, lastInsertRowid, contact.type, contact.value, contact.extension || null,
              contact.label, source.verifiedAt || null
            );
          }
        }

        capabilities.forEach((capability, index) => insertCapability.run(resource.id, capability, index));
        keywords.forEach((keyword) => insertKeyword.run(resource.id, normalizeText(keyword), 1));
        for (const assignment of mergeResourceTags(assignedTags)) {
          assertKnownTag(knownTags, assignment.id);
          insertResourceTag.run(resource.id, assignment.id, clamp01(assignment.weight), assignment.role);
        }
      }

      this.db.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES ('seed_hash', ?)").run(seedHash);
      this.db.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES ('seed_synced_at', ?)").run(now);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  loadCaches() {
    this.tags = new Map(
      this.db.prepare("SELECT id, label, category, description FROM tags").all().map((tag) => [tag.id, tag])
    );
    this.aliases = this.db.prepare("SELECT tag_id, alias, normalized_alias FROM tag_aliases").all();
    this.relations = new Map();
    for (const relation of this.db.prepare("SELECT * FROM tag_relations").all()) {
      if (!this.relations.has(relation.source_tag_id)) this.relations.set(relation.source_tag_id, []);
      this.relations.get(relation.source_tag_id).push(relation);
    }
    this.compiledExtractionRules = (this.searchRules.extractionRules || []).map((rule) => ({
      ...rule,
      regex: new RegExp(rule.pattern, "i")
    }));
    this.scopes = new Map();
    for (const { id, scope } of this.resourcesSeed.resources) {
      if (!scope) continue;
      const rule = this.searchRules.localGuides[scope.guide];
      this.scopes.set(id, {
        ...scope,
        topic: new RegExp(rule.topic),
        intent: new RegExp(rule.intent),
        exclude: new RegExp(rule.exclude)
      });
    }
  }

  loadSources(id) {
    const contacts = this.db.prepare(`
      SELECT source_id, contact_type AS type, value, extension, label FROM resource_contacts
      WHERE resource_id = ? ORDER BY id
    `).all(id);
    return this.db.prepare(`
      SELECT id, title, url, publisher, published_at AS publishedAt, verified_at AS verifiedAt, status, evidence
      FROM resource_sources WHERE resource_id = ? ORDER BY id
    `).all(id).map(({ id: sourceId, evidence, ...source }) => ({
      ...source,
      evidence: JSON.parse(evidence || "{}"),
      contacts: contacts.filter((contact) => contact.source_id === sourceId)
    }));
  }

  search({
    problem,
    place = "",
    selectedGroup = "auto",
    domains = [],
    limit,
    tagMode = "rules",
    providedTags = []
  }) {
    const normalizedProblem = normalizeText(problem);
    if (!normalizedProblem) throw new Error("problem is required");

    const normalizedTagMode = ["rules", "llm", "combined"].includes(tagMode) ? tagMode : "rules";
    const directTags = this.extractTags(
      normalizedProblem,
      selectedGroup,
      domains,
      normalizedTagMode,
      providedTags
    );
    const expandedTags = this.expandTags(directTags);
    const keywordMatches = this.db
      .prepare("SELECT resource_id, keyword, weight FROM resource_keywords WHERE instr(?, keyword) > 0")
      .all(normalizedProblem);
    const fuzzyMatches = this.searchFuzzyText(normalizedProblem, directTags);

    const candidateIds = new Set(keywordMatches.map((row) => row.resource_id));
    fuzzyMatches.forEach((matches, resourceId) => {
      if (matches.length) candidateIds.add(resourceId);
    });
    const expandedTagIds = [...expandedTags.keys()];
    if (expandedTagIds.length) {
      const placeholders = expandedTagIds.map(() => "?").join(",");
      const rows = this.db
        .prepare(`SELECT DISTINCT resource_id FROM resource_tags WHERE tag_id IN (${placeholders})`)
        .all(...expandedTagIds);
      rows.forEach((row) => candidateIds.add(row.resource_id));
    }

    if (!candidateIds.size) {
      candidateIds.add("hotline-12345");
      candidateIds.add("street-community");
    }

    // A tag can identify the issue, but cannot establish the user's jurisdiction.
    const topicText = normalizedProblem.normalize("NFKC").replace(/\s/g, "");
    const region = normalizeText(place).replace(/\s/g, "");
    let needsDistrict = false;
    for (const [id, scope] of this.scopes) {
      candidateIds.delete(id);
      if (!scope.topic.test(topicText) || !scope.intent.test(topicText) || scope.exclude.test(topicText)) continue;
      const location = matchDistrict(scope, region, topicText, this.searchRules.localGuides.districts);
      if (location === "match") candidateIds.add(id);
      if (location === "missing") needsDistrict = true;
    }
    const resources = this.loadResources([...candidateIds]);
    const keywordByResource = groupBy(keywordMatches, (row) => row.resource_id);
    const scored = resources
      .map((resource) =>
        this.scoreResource(
          resource,
          expandedTags,
          keywordByResource.get(resource.id) || [],
          fuzzyMatches.get(resource.id) || [],
          normalizedProblem
        )
      )
      .sort((left, right) => Number(Boolean(right.guide)) - Number(Boolean(left.guide))
        || right.score - left.score || left.name.localeCompare(right.name, "zh-CN"));

    const resultLimit = Math.min(
      Number(limit || this.searchRules.limits?.maxResults || 6),
      this.searchRules.limits?.maxResults || 6
    );
    const minimumScore = Number(this.searchRules.limits?.minimumScore || 0);
    let results = scored.filter((resource) => resource.guide || resource.score >= minimumScore).slice(0, resultLimit);
    if (!results.length && scored.length) results = scored.slice(0, Math.min(2, resultLimit));

    const matchedTags = serializeTags(directTags, this.tags);
    return {
      strategy: `sqlite-tag-relations:${normalizedTagMode}`,
      tagMode: normalizedTagMode,
      place,
      needsDistrict: needsDistrict && !results[0]?.guide,
      matchedTags,
      expandedTags: serializeTags(
        new Map([...expandedTags].filter(([id]) => !directTags.has(id))),
        this.tags
      ),
      results,
      diagnostics: buildDiagnostics(matchedTags, results)
    };
  }

  extractTags(problem, selectedGroup, domains, tagMode, providedTags) {
    const tags = new Map();
    const matching = this.searchRules.matching || {};

    const addTag = (id, weight, source, term = "", explanation = "") => {
      if (!this.tags.has(id)) return;
      const existing = tags.get(id);
      const next = {
        id,
        weight: Math.max(existing?.weight || 0, clamp01(weight)),
        direct: true,
        sources: new Set(existing?.sources || []),
        terms: new Set(existing?.terms || []),
        explanations: new Set(existing?.explanations || [])
      };
      next.sources.add(source);
      if (term) next.terms.add(term);
      if (explanation) next.explanations.add(explanation);
      tags.set(id, next);
    };

    if (tagMode !== "llm") {
      for (const domain of domains || []) {
        addTag(domain, matching.domainInputWeight ?? 0.92, "problem-domain");
      }

      const groupTag = this.searchRules.groupTagMap?.[selectedGroup];
      if (groupTag) addTag(groupTag, matching.groupInputWeight ?? 0.95, "selected-group");

      for (const rule of this.compiledExtractionRules) {
        const match = problem.match(rule.regex);
        if (!match) continue;
        for (const tag of rule.tags || []) addTag(tag.id, tag.weight ?? 1, "rule", match[0]);
      }

      for (const alias of this.aliases) {
        if (alias.normalized_alias.length < 2 || !problem.includes(alias.normalized_alias)) continue;
        addTag(alias.tag_id, matching.aliasMatchWeight ?? 0.88, "alias", alias.alias);
      }
    }

    if (tagMode !== "rules") {
      for (const tag of providedTags || []) {
        const source = tag.source === "rule" ? "rule" : "llm";
        addTag(
          String(tag.id || ""),
          Number(tag.confidence ?? tag.weight ?? 0.7),
          source,
          "",
          String(tag.reason || "").trim().slice(0, 100)
        );
      }
    }

    if (!tags.size) addTag("general", 0.7, "fallback");
    return tags;
  }

  expandTags(directTags) {
    const matching = this.searchRules.matching || {};
    const relationMultipliers = this.searchRules.relationTypeMultipliers || {};
    const maxDepth = Number(this.searchRules.limits?.maxDepth || 2);
    const maxTags = Number(this.searchRules.limits?.maxExpandedTags || 30);
    const minimumWeight = Number(matching.minimumExpandedWeight || 0.28);
    const decay = Number(matching.relationDepthDecay || 0.82);
    const expanded = new Map();
    const queue = [];

    for (const [id, tag] of directTags) {
      expanded.set(id, {
        ...tag,
        sources: new Set(tag.sources),
        terms: new Set(tag.terms),
        explanations: new Set(tag.explanations),
        depth: 0
      });
      queue.push({ id, weight: tag.weight, depth: 0 });
    }

    while (queue.length && expanded.size < maxTags) {
      const current = queue.shift();
      if (current.depth >= maxDepth) continue;
      for (const relation of this.relations.get(current.id) || []) {
        const multiplier = Number(relationMultipliers[relation.relation_type] ?? 0.75);
        const nextWeight = current.weight * Number(relation.weight) * multiplier * Math.pow(decay, current.depth);
        if (nextWeight < minimumWeight) continue;

        const existing = expanded.get(relation.target_tag_id);
        if (existing && existing.weight >= nextWeight) continue;
        expanded.set(relation.target_tag_id, {
          id: relation.target_tag_id,
          weight: nextWeight,
          direct: directTags.has(relation.target_tag_id),
          sources: new Set([`relation:${relation.relation_type}`]),
          terms: new Set(),
          explanations: new Set(),
          depth: current.depth + 1,
          via: current.id
        });
        queue.push({ id: relation.target_tag_id, weight: nextWeight, depth: current.depth + 1 });
      }
    }
    return expanded;
  }

  searchFuzzyText(problem, directTags) {
    const terms = buildFuzzyTerms(problem, directTags, this.tags, this.searchRules.stopWords || []);
    const matches = new Map();
    const statement = this.db.prepare(`
      SELECT resource_id, name, bm25(resource_fts, 0, 4, 1) AS rank
      FROM resource_fts
      WHERE resource_fts MATCH ?
      ORDER BY rank
      LIMIT 20
    `);

    for (const term of terms) {
      if ([...term].length < 3) continue;
      let rows = [];
      try {
        rows = statement.all(`"${escapeFtsPhrase(term)}"`);
      } catch {
        continue;
      }
      for (const row of rows) {
        if (!matches.has(row.resource_id)) matches.set(row.resource_id, []);
        matches.get(row.resource_id).push({
          term,
          nameMatch: normalizeText(row.name).includes(term),
          rank: Number(row.rank || 0)
        });
      }
    }
    return matches;
  }

  loadResources(ids) {
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const resources = this.db
      .prepare(`SELECT * FROM resources WHERE status = 'active' AND id IN (${placeholders})`)
      .all(...ids);
    const capabilities = this.db
      .prepare(`SELECT * FROM resource_capabilities WHERE resource_id IN (${placeholders}) ORDER BY resource_id, sort_order`)
      .all(...ids);
    const tags = this.db
      .prepare(`
        SELECT rt.resource_id, rt.tag_id, rt.weight, rt.role, t.label, t.category
        FROM resource_tags rt
        JOIN tags t ON t.id = rt.tag_id
        WHERE rt.resource_id IN (${placeholders})
      `)
      .all(...ids);
    const capabilityMap = groupBy(capabilities, (row) => row.resource_id);
    const tagMap = groupBy(tags, (row) => row.resource_id);

    return resources.map((resource) => ({
      ...resource,
      canHelp: (capabilityMap.get(resource.id) || []).map((row) => row.capability),
      tags: tagMap.get(resource.id) || []
    }));
  }

  scoreResource(resource, expandedTags, keywordMatches, fuzzyMatches, problem) {
    const scoring = this.searchRules.scoring || {};
    let tagScore = 0;
    let keywordScore = 0;
    let textScore = 0;
    const reasons = [];

    for (const resourceTag of resource.tags) {
      const queryTag = expandedTags.get(resourceTag.tag_id);
      if (!queryTag) continue;
      const unitWeight = queryTag.direct
        ? Number(scoring.directTagWeight || 28)
        : Number(scoring.relatedTagWeight || 18);
      tagScore += unitWeight * Number(resourceTag.weight) * queryTag.weight;
      reasons.push(
        queryTag.direct
          ? `${formatDirectTagSource(queryTag.sources)}：${resourceTag.label}`
          : `关联标签：${resourceTag.label}（由${this.tags.get(queryTag.via)?.label || queryTag.via || "相关标签"}传播，权重${queryTag.weight.toFixed(2)}）`
      );
    }

    for (const match of keywordMatches) {
      keywordScore += Number(scoring.keywordWeight || 11) * Number(match.weight);
      reasons.push(`关键词：${match.keyword}`);
    }

    for (const match of deduplicateFuzzyMatches(fuzzyMatches)) {
      const lengthFactor = Math.min(1.5, Math.max(0.65, [...match.term].length / 4));
      textScore +=
        (match.nameMatch
          ? Number(scoring.nameMatchWeight || 9)
          : Number(scoring.textMatchWeight || 4)) * lengthFactor;
      reasons.push(`模糊匹配：${match.term}`);
    }

    tagScore = Math.min(tagScore, Number(scoring.tagScoreCap || 72));
    keywordScore = Math.min(keywordScore, Number(scoring.keywordScoreCap || 30));
    textScore = Math.min(textScore, Number(scoring.textScoreCap || 18));

    if (problem.includes("不知道找谁") && resource.id === "hotline-12345") {
      keywordScore = Math.min(Number(scoring.keywordScoreCap || 30), keywordScore + 12);
      reasons.push("适合作为未知主管部门的路由入口");
    }

    const scope = this.scopes.get(resource.id);
    if (scope) reasons.unshift(`地区与事项匹配：${scope.name}`);
    return {
      id: resource.id,
      ...(scope && { guide: scope.guide, region: scope.name, sources: this.loadSources(resource.id) }),
      name: resource.name,
      actor: resource.actor,
      canHelp: resource.canHelp,
      verify: resource.verify,
      risk: resource.risk,
      score: Math.round(Math.min(100, tagScore + keywordScore + textScore)),
      reasons: [...new Set(reasons)].slice(0, 5),
      matchedTagIds: resource.tags
        .filter((tag) => expandedTags.has(tag.tag_id))
        .map((tag) => tag.tag_id),
      retrieval: {
        tagScore: Math.round(tagScore),
        keywordScore: Math.round(keywordScore),
        textScore: Math.round(textScore)
      }
    };
  }

  getStats() {
    return {
      resources: this.db.prepare("SELECT COUNT(*) AS count FROM resources").get().count,
      tags: this.db.prepare("SELECT COUNT(*) AS count FROM tags").get().count,
      relations: this.db.prepare("SELECT COUNT(*) AS count FROM tag_relations").get().count,
      syncedAt: this.db.prepare("SELECT value FROM metadata WHERE key = 'seed_synced_at'").get()?.value || null
    };
  }
}

function matchDistrict(scope, place, problem, districts) {
  // A cross-district application still uses the school district for enrolled pupils.
  const school = problem.match(/(?:学籍(?:所在区)?|就读)(?:在|是|位于|:)?(?:上海市?)?([\u4e00-\u9fa5]{2})/);
  if (school && districts.includes(school[1])) return school[1] === scope.district ? "match" : "other";
  const cityOnly = !place || place === scope.city || place === scope.city + "市";
  if (!cityOnly && !place.includes(scope.district)) return "other";
  if (problem.includes("不在" + scope.district) || problem.includes("不是" + scope.district)) return "other";
  const elsewhere = districts.some((district) => district !== scope.district && problem.includes(district));
  if (elsewhere || /学籍在外区|外区学籍/.test(problem)) return "other";
  if (!cityOnly || problem.includes(scope.district)) return "match";
  const locationText = problem.replace(/地区|区教育局|区招考中心|区里|哪个区|市教委|市教育局|市里/g, "");
  if (/(?:区|县|省)|(?<!上海)市/.test(locationText)) return "other";
  return "missing";
}

function normalizeResourceTag(tag) {
  if (typeof tag === "string") return { id: tag, weight: 1, role: "topic" };
  return {
    id: tag.id,
    weight: Number(tag.weight ?? 1),
    role: tag.role || "topic"
  };
}

function mergeResourceTags(tags) {
  const merged = new Map();
  for (const tag of tags) {
    const existing = merged.get(tag.id);
    if (!existing || tag.weight > existing.weight) merged.set(tag.id, tag);
  }
  return [...merged.values()];
}

function assertKnownTag(knownTags, id) {
  if (!knownTags.has(id)) throw new Error(`Unknown tag referenced by seed data: ${id}`);
}

function normalizeText(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function clamp01(value) {
  const number = Number(value ?? 1);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function groupBy(items, keyFn) {
  const grouped = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }
  return grouped;
}

function serializeTags(tagMap, tags) {
  return [...tagMap.values()]
    .sort((left, right) => right.weight - left.weight)
    .map((tag) => ({
      id: tag.id,
      label: tags.get(tag.id)?.label || tag.id,
      category: tags.get(tag.id)?.category || "unknown",
      weight: Number(tag.weight.toFixed(3)),
      direct: Boolean(tag.direct),
      via: tag.via || null,
      sources: [...(tag.sources || [])],
      terms: [...(tag.terms || [])],
      explanations: [...(tag.explanations || [])]
    }));
}

function buildDiagnostics(matchedTags, results) {
  const specificTags = matchedTags.filter((tag) => tag.category === "issue" || tag.category === "intent");
  const topScore = Number(results[0]?.score || 0);
  const secondScore = Number(results[1]?.score || 0);
  return {
    directTagCount: matchedTags.length,
    specificTagCount: specificTags.length,
    issueTagCount: specificTags.filter((tag) => tag.category === "issue").length,
    intentTagCount: specificTags.filter((tag) => tag.category === "intent").length,
    resultCount: results.length,
    topScore,
    scoreGap: results.length > 1 ? topScore - secondScore : topScore
  };
}

function formatDirectTagSource(sources) {
  const sourceSet = new Set(sources || []);
  const hasLlm = sourceSet.has("llm");
  const hasRule = ["rule", "alias", "problem-domain", "selected-group"].some((source) => sourceSet.has(source));
  if (hasLlm && hasRule) return "规则+LLM标签";
  if (hasLlm) return "LLM标签";
  return "直接标签";
}

function buildFuzzyTerms(problem, directTags, tags, stopWords) {
  const terms = new Set();
  for (const tag of directTags.values()) {
    for (const term of tag.terms || []) terms.add(normalizeText(term));
    const label = normalizeText(tags.get(tag.id)?.label || "");
    if ([...label].length >= 3) terms.add(label);
  }

  let cleaned = problem;
  for (const stopWord of stopWords) cleaned = cleaned.replaceAll(normalizeText(stopWord), " ");
  const chunks = cleaned.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  for (const chunk of chunks) {
    const chars = [...chunk];
    if (chars.length >= 3 && chars.length <= 12) terms.add(chunk);
    for (const size of [6, 5, 4, 3]) {
      if (chars.length < size) continue;
      for (let index = 0; index <= chars.length - size; index += 1) {
        terms.add(chars.slice(index, index + size).join(""));
        if (terms.size >= 30) return [...terms];
      }
    }
  }
  return [...terms].slice(0, 30);
}

function deduplicateFuzzyMatches(matches) {
  const unique = new Map();
  for (const match of matches) {
    const existing = unique.get(match.term);
    if (!existing || (match.nameMatch && !existing.nameMatch)) unique.set(match.term, match);
  }
  return [...unique.values()];
}

function escapeFtsPhrase(value) {
  return String(value).replace(/"/g, '""');
}

module.exports = { ResourceDatabase };
