import { $, escapeHtml } from "./utils.js";
import { maskContacts, startTrace, updateTrace } from "./run-trace.mjs";

const storageKey = "infobridge.runLog.v1";
const clock = (ms) => new Date(ms).toLocaleTimeString("zh-CN", { hour12: false });
const duration = (ms) => ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s";
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="assets/icons.svg#${escapeHtml(name)}"/></svg>`;

function formatOutput(raw) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function loadHistory() {
  try {
    const history = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
    for (const run of history) {
      if (run.state === "运行中") updateTrace(run, { event: "analysis.cancelled" });
    }
    return history;
  } catch {
    return [];
  }
}

export function createRunLog(labels) {
  const history = loadHistory();
  const selector = $("#logRuns");
  const timeline = $("#timeline");
  const mask = $("#maskLog");
  const message = $("#logMessage");
  const copy = $("#copyLog");
  const clear = $("#clearLogs");
  const display = (value) => mask.checked ? maskContacts(value) : String(value);
  let current = history[0];
  let selected = -1;
  const inspector = $("#inspector");
  const detail = (text) => escapeHtml(display(text));

  function persist() {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(history));
    } catch {
      message.textContent = "当前记录仅在本次页面打开期间可用。";
    }
  }

  function inspect() {
    const index = selected < 0 ? current.steps.length - 1 : selected;
    const step = current.steps[index];
    [...timeline.children].forEach((row, i) => {
      row.firstChild.setAttribute("aria-pressed", String(index === i));
    });
    if (!step) return inspector.replaceChildren();
    const time = clock(step.time) + (step.elapsed != null ? " · " + duration(step.elapsed) : "");
    const { 任务: task, ...values } = step.fields;
    if (step.request && step.attempts === 1) {
      delete values["请求 1"];
      values["请求方式"] = step.request.transport === "proxy" ? "本地代理" : "浏览器直连";
      values["响应格式"] = step.request.format;
      values["输出上限"] = step.request.limit + " tokens";
    }
    const fields = Object.entries(values).filter(([, value]) => value);
    const raw = step.raw && display(formatOutput(step.raw));
    const end = step.raw && task && step.state === "完成";
    inspector.innerHTML = `
      <div class="log-heading"><h2>${escapeHtml(step.title)}</h2><time>${time}</time></div>
      <p class="purpose">${detail(task || step.summary)}</p>
      ${task && !end ? `<p class="muted">${detail(step.summary)}</p>` : ""}
      ${fields.length ? `<dl class="${step.request ? "params" : ""}">${fields.map(([key, value]) =>
        `<div><dt>${escapeHtml(key)}</dt><dd>${detail(value)}</dd></div>`).join("")}</dl>` : ""}
      ${raw ? `<div class="log-heading"><h3>模型原文</h3>
        <button class="copy-button" type="button">${icon("Copy")}复制</button></div>
        <pre>${escapeHtml(raw)}</pre>` : ""}
      ${end ? `<p class="parsed">${icon("Check")}${detail(step.summary)}</p>` : ""}`;
    inspector.querySelector(".copy-button")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      try {
        await navigator.clipboard.writeText(display(step.raw));
        button.textContent = "已复制";
      } catch {
        button.textContent = "复制失败";
      }
    });
  }

  function renderStep(step, index) {
    const row = timeline.children[index] || document.createElement("li");
    if (!row.firstChild) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-controls", "inspector");
      button.addEventListener("click", () => {
        selected = index;
        inspect();
        if (matchMedia("(max-width: 800px)").matches) inspector.scrollIntoView({ block: "start" });
      });
      row.append(button);
      timeline.append(row);
    }
    const status = { "完成": "Check", "跳过": "Minus", "进行中": "Clock3" }[step.state] || "CircleAlert";
    row.dataset.state = step.state;
    row.firstChild.innerHTML = `<span class="step-number">${String(index + 1).padStart(2, "0")}</span>
      <span>${escapeHtml(step.title)}</span><span class="step-state">${icon(status)}${escapeHtml(step.state)}</span>${icon("ChevronRight")}`;
  }

  function showRun(reset = true, changed) {
    const empty = !current;
    $("#logEmpty").hidden = !empty;
    $("#logContent").hidden = empty;
    clear.disabled = empty || history.some((run) => run.state === "运行中");
    copy.disabled = empty;
    selector.hidden = empty;
    if (reset) {
      timeline.replaceChildren();
      selector.replaceChildren(...history.map((run) =>
        new Option(new Date(run.time).toLocaleDateString("zh-CN", {month:"short", day:"numeric"}) + "  " + clock(run.time) + "  " + display(run.question).slice(0, 18), run.id)
      ));
    }
    if (empty) {
      $("#logQuestion").textContent = "";
      $("#logMeta").textContent = "";
      inspector.replaceChildren();
      return;
    }
    selector.value = current.id;
    $("#stepCount").textContent = current.steps.length + " 个步骤";
    $("#returnToResult").textContent = current === history[0] && !$("#result").classList.contains("hidden") ? "返回查询结果" : "返回办事查询";
    $("#logQuestion").textContent = display(current.question);
    $("#runState").textContent = current.state;
    $("#runState").dataset.state = current.state;
    $("#logMeta").textContent = [
      current.place && display(current.place), current.mode, "LLM 请求 " + current.requests + " 次",
      current.elapsed != null && "耗时 " + duration(current.elapsed)
    ].filter(Boolean).join("  ·  ");
    if (reset) current.steps.forEach(renderStep);
    else if (changed) renderStep(changed, current.steps.indexOf(changed));
    if (reset || selected < 0 || current.steps[selected] === changed) inspect();
  }

  function record(entry) {
    if (entry.event === "analysis.start") {
      selected = -1;
      current = startTrace(entry);
      history.unshift(current);
      history.splice(8);
      message.textContent = "";
      showRun();
    } else {
      const run = history.find((item) => item.id === entry.runId);
      if (!run) return;
      const changed = updateTrace(run, entry, labels);
      if (current === run) showRun(false, changed);
      else clear.disabled = history.some((item) => item.state === "运行中");
    }
    persist();
  }

  selector.addEventListener("change", () => {
    selected = -1;
    current = history.find((run) => run.id === selector.value);
    message.textContent = "";
    showRun();
  });
  mask.addEventListener("change", () => showRun());
  $("#currentLog").addEventListener("click", () => {
    selected = -1;
    current = history[0];
    showRun();
  });
  copy.addEventListener("click", async () => {
    const lines = [current.question, $("#logMeta").textContent];
    for (const step of current.steps) {
      lines.push("", clock(step.time) + " " + step.title + " · " + step.state, step.summary);
      for (const [key, value] of Object.entries(step.fields)) {
        if (value) lines.push(key + "：" + value);
      }
    }
    try {
      await navigator.clipboard.writeText(display(lines.join("\n")));
      message.textContent = "已复制本次日志摘要（不含模型原文）。";
    } catch {
      message.textContent = "无法访问剪贴板。";
    }
  });
  clear.addEventListener("click", () => {
    if (!confirm("清空当前标签页的运行记录？后端日志文件不受影响。")) return;
    history.length = 0;
    current = null;
    persist();
    showRun();
    message.textContent = "";
  });
  showRun();
  return { record, isRunning: (id) => history.some((run) => run.id === id && run.state === "运行中") };
}
