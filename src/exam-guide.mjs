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
    ? "上海体育统考项目选定后不得更改。"
    : cohort + "的选项规定待核实，请先确认适用文件。";
  if (policy && !district) rule += cohort + "徐汇区细则和体育考试咨询电话待核实。";
  let step = stage.step;
  let ask = stage.ask;
  let goal = stage.goal;
  if (byPhone && phone) {
    step = phone.type === "consultation"
      ? "致电徐汇区教育局，核实" + cohort + "体育选项规定。"
      : "拨打" + phone.label + "，询问" + cohort + "体育中考负责窗口。";
    if (phone.type === "referral") {
      ask = "请问" + cohort + "徐汇体育中考选项由哪个窗口负责，能否提供电话或转接？";
      goal = "确认负责窗口和联系方式。";
    } else if (stage.id === "mismatch") {
      step = "致电区教育局，询问如何核查申报表与系统记录的差异。";
      ask = "申报表与系统项目不一致。请问谁负责核查，需要提供什么材料？";
    } else if (stage.id === "unknown" || stage.id === "draft") {
      ask = "我在徐汇，想换体育中考项目。哪一步算正式选定？我该找谁核对申报状态？";
      goal = "明确选定标准和核对申报状态的途径。";
    }
  } else if (byPhone) {
    step = "区级咨询电话待核实，请先向报名点核对本届体育考试通知。";
  }
  const note = district
    ? district.evidence.examYear + " 年徐汇申报表明确，确认上交后不再更改。学校报送日期不能当作个人换项期限。"
    : cohort + "徐汇区细则和体育专线待核实，先向报名点或区教育局确认。";
  const phoneText = phone ? (byPhone ? "" : "如需咨询，") + phone.label + " " + formatPhone(phone) : "";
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
      "确认考试年份和学籍区。个别报名考生核实报名区。",
      rule,
      stage.prepare,
      step,
      ...(phone ? [guide.region + " · " + (phone.year ? phone.year + " 年公布 · " : "") + phoneText] : []),
      "可直接问「" + ask + "」",
      next,
      reminder
    ]
  };
}
