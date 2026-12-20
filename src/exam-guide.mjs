// A school's registration and a student's final event selection are distinct.
function examYear(text, currentYear) {
  const year = text.match(/(20\d{2})(?:年(?!级)|届|中考|体育|$)/);
  if (year) return Number(year[1]);
  if (text.includes("明年")) return currentYear + 1;
  if (text.includes("去年")) return currentYear - 1;
  if (text.includes("今年")) return currentYear;
  return null;
}

export function createExamGuide(problem, resource, patterns, now = new Date()) {
  const text = problem.normalize("NFKC").replace(/\s/g, "");
  const currentYear = Number(now.toLocaleString("en-US", { timeZone: "Asia/Shanghai", year: "numeric" }));
  const year = examYear(text, currentYear);
  const targetYear = year || currentYear;
  const sources = resource.sources.filter((source) => {
    if (source.status !== "verified" || !source.verifiedAt || !source.evidence?.extracts?.length) return false;
    const { examYear, validFrom, validThrough } = source.evidence;
    if (examYear && examYear !== targetYear) return false;
    if (validFrom && targetYear < Number(validFrom.slice(0, 4))) return false;
    if (validThrough && targetYear > Number(validThrough.slice(0, 4))) return false;
    return true;
  });
  const contacts = sources.flatMap((source) => (source.contacts || []).map((contact) => ({
    ...contact,
    hours: source.evidence.hours,
    year: source.evidence.examYear,
    url: source.url
  })));
  const { stages, schoolUnavailable } = patterns;
  const stage = stages.find((item) => item.pattern && new RegExp(item.pattern).test(text));
  return {
    region: resource.region,
    year,
    sources,
    contacts,
    stages,
    stageId: stage?.id || "unknown",
    individual: /个别报名|返沪生|往届生|回沪报考/.test(text),
    needsDistrictHelp: new RegExp(schoolUnavailable).test(text) || /电话|哪个科室|教育局|找谁|哪个部门/.test(text)
  };
}

export function formatPhone(contact) {
  return contact.extension ? contact.value + " 转 " + contact.extension : contact.value;
}

export function examAdvice(guide, stageId) {
  const { sources, contacts, year, individual } = guide;
  const stage = guide.stages.find((item) => item.id === stageId);
  const policy = sources.find((source) => source.evidence.type === "policy");
  const district = sources.find((source) => source.evidence.type === "exam");
  const specialty = contacts.find((item) => item.type === "consultation");
  const referral = contacts.find((item) => item.type === "referral");
  const phone = individual ? referral : specialty || referral;
  const byPhone = individual || stage.id === "confirmed" || stage.id === "unknown" ||
    (guide.needsDistrictHelp && stage.id !== "injury");
  const cohort = year ? year + " 年" : "本届";
  const hasRule = Boolean(policy || district);
  let rule = hasRule
    ? "无特殊情况，体育统考项目正式选定后通常按原申报执行。能否调整，请由徐汇区教育局负责体育考试的窗口结合本届规定和你的情况确认。"
    : cohort + "的选项规定待核实，请先确认适用文件。";
  if (policy && !district) rule += cohort + "徐汇区细则和体育考试咨询电话待核实。";
  let step = stage.step;
  let ask = stage.ask;
  let goal = stage.goal;
  if (byPhone && phone) {
    step = phone.type === "consultation"
      ? "拨打徐汇区教育局体育考试咨询电话，请负责窗口核实你的申报状态和能否调整。"
      : "拨打" + phone.label + "，询问" + cohort + "体育中考负责窗口。";
    if (phone.type === "referral") {
      ask = "请问" + cohort + "徐汇体育中考选项由哪个科室或窗口负责？我想核实自己的申报状态和能否调整，能否提供电话或帮忙转接？";
      goal = "接通负责体育考试选项的窗口，核实个案。";
    } else if (stage.id === "mismatch") {
      step = "致电区教育局，询问如何核查申报表与系统记录的差异。";
      ask = "申报表与系统项目不一致。请问谁负责核查，需要提供什么材料？";
    } else if (stage.id === "unknown" || stage.id === "draft") {
      ask = "我在徐汇，想换体育中考项目。请问哪一步算正式选定？按我目前的申报状态和实际情况，还有调整或核查的流程吗？";
      goal = "确认当前申报状态、能否调整，以及有无办理期限和材料要求。";
    }
  } else if (byPhone) {
    step = "区级咨询电话待核实，请先向报名点核对本届体育考试通知。";
  }
  const note = district
    ? district.evidence.examYear + " 年区级文件的学校报送日期不是个人换项期限。若怀疑录入有误，可询问核查流程；伤病缓考与换项是两件事。"
    : cohort + "徐汇区细则和体育专线待核实，先向报名点或区教育局确认。";
  const fallback = contacts.find((item) => item !== phone && item.type === phone?.type);
  const next = byPhone && fallback
    ? "若未接通，可改拨" + fallback.label + " " + formatPhone(fallback) + "。"
    : "请对方告知本届通知名称和核对记录的途径。";
  const reminder = "记下咨询日期、接听部门和答复，保存适用的通知。";
  return {
    stageId,
    rule,
    phone: byPhone ? phone : null,
    ask,
    goal,
    modelNote: note,
    steps: [step, next, reminder],
    takeawayChecklist: [
      "考试年份、学籍所在区和学校。个别报名考生准备报名区信息。",
      "当前项目、希望调整的项目和具体原因。",
      stage.prepare
    ]
  };
}
