export function checklistKey(text) {
  return text.normalize("NFKC").replace(/[\p{P}\p{Z}\s]/gu, "");
}

export function pickGuideChecklist(items, guide, apiKey = "") {
  if (!Array.isArray(items)) return [];
  const seen = new Set([...guide.steps, guide.ask].filter(Boolean).map(checklistKey));
  const result = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    const key = checklistKey(text);
    if (!key || seen.has(key) || text.length > 90 || /[\r\n]/.test(text)) continue;
    if (apiKey && text.includes(apiKey)) continue;
    if (/https?:|www\.|(?:\d[ -]?){7,}|拨打|打电话|致电|转接|联系(?:区|学校|教育局|考点|老师|窗口|主管|相关)|提交.{0,10}(?:申请|材料)|必须.{0,12}(?:提交|提供|携带)|(?:不得|不能|保证|可以直接|一定能)(?:更改|更换|改项|换项|调整)|(?:记录|保存).{0,10}(?:答复|工单|回执)/i.test(text)) continue;
    seen.add(key);
    result.push(text);
    if (result.length === 5) break;
  }
  return result;
}
