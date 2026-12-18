import { buildMapLink, buildSearchLinks } from "./rules.js";

export async function collectExternalContext(problem, place, fallback, settings, rules) {
  const context = { web: [], map: [], errors: [] };
  const queries = [...new Set(fallback.queries)].slice(0, 4);

  if (settings.useWebSearch) {
    for (const query of queries.slice(0, 3)) {
      try {
        const result = await searchWeb(query);
        context.web.push(...result.results.map((item) => ({ ...item, query })));
      } catch (error) {
        context.errors.push(`联网搜索失败：${query}：${error.message}`);
        context.web.push(...buildSearchLinks(query));
      }
    }
  } else {
    context.web.push(...queries.flatMap(buildSearchLinks));
  }

  if (settings.useMapSearch && place) {
    const mapQueries = rules.inferMapQueries(problem, fallback).slice(0, 5);
    try {
      const result = await searchMap(place, mapQueries, settings.mapRadius);
      context.map.push(...result.results);
      if (result.links) context.map.push(...result.links);
    } catch (error) {
      context.errors.push(`地图查找失败：${error.message}`);
      context.map.push(...mapQueries.map((query) => buildMapLink(place, query)));
    }
  }

  return context;
}

export async function searchResourceDatabase(problem, place, selectedGroup, domains, options = {}) {
  const response = await fetch("/api/resource-search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      problem,
      place,
      selectedGroup,
      domains,
      tagMode: options.tagMode || "rules",
      providedTags: options.providedTags || [],
      limit: 6
    })
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function searchWeb(query) {
  const response = await fetch("/api/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit: 4 })
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function searchMap(place, queries, radius) {
  const response = await fetch("/api/map-search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ place, queries, radius, limit: 5 })
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
