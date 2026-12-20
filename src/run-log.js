import { $, escapeHtml } from "./utils.js";
import { maskContacts, startTrace, updateTrace } from "./run-trace.mjs";

const storageKey = "infobridge.runLog.v1";
const clock = (ms) => new Date(ms).toLocaleTimeString("zh-CN", { hour12: false });
const duration = (ms) => ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s";
const hasPending = (run) => run.state === "运行中" || run.steps.some((step) => step.state === "进行中");
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="assets/icons.svg#${escapeHtml(name)}"/></svg>`;

function loadHistory() {
  try {
    const history = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
    for (const run of history) {
      for (const step of run.steps) {
        if (step.checklistId && step.state === "进行中") {
          updateTrace(run, { event: "guide.checklist.cancel", payload: { id: step.checklistId } });
        }
      }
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

  function persist() {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(history));
    } catch {
      message.textContent = "当前记录仅在本次页面打开期间可用。";
    }
  }

  function renderStep(step, index) {
    const fields = Object.entries(step.fields).filter(([, value]) => value);
    const hasDetail = fields.length || step.raw;
    const time = clock(step.time) + (step.elapsed != null ? " · " + duration(step.elapsed) : "");
    const summary = `<span class="marker">${icon(step.icon)}</span>
      <span class="step-heading"><strong>${escapeHtml(step.title)}</strong>
        <span class="step-state">${escapeHtml(step.state)}</span></span>
      <span class="step-time">${time}</span>
      <span class="step-summary">${escapeHtml(display(step.summary))}</span>`;
    const row = timeline.children[index] || document.createElement("li");
    const content = hasDetail ? `<details ${row.querySelector("details")?.open ? "open" : ""}>
      <summary>${summary}${icon("ChevronDown")}</summary>
      <div class="step-body">
        <dl>${fields.map(([label, value]) =>
          `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(display(value))}</dd></div>`).join("")}</dl>
        ${step.raw ? `<details class="raw-output" ${row.querySelector(".raw-output")?.open ? "open" : ""}>
          <summary>模型原文</summary><pre>${escapeHtml(display(step.raw))}</pre>
        </details>` : ""}
      </div>
    </details>` : `<div class="step-static">${summary}</div>`;
    row.dataset.state = step.state;
    row.innerHTML = content;
    if (!row.parentNode) timeline.append(row);
  }

  function showRun(reset = true, changed) {
    const empty = !current;
    $("#logEmpty").hidden = !empty;
    $("#logContent").hidden = empty;
    clear.disabled = empty || history.some(hasPending);
    copy.disabled = empty;
    if (reset) {
      timeline.replaceChildren();
      selector.replaceChildren(...history.map((run) =>
        new Option(clock(run.time) + "  ·  " + display(run.question).slice(0, 55), run.id)
      ));
    }
    if (empty) {
      $("#logQuestion").textContent = "";
      $("#logMeta").textContent = "";
      return;
    }
    selector.value = current.id;
    $("#logQuestion").textContent = display(current.question);
    $("#runState").textContent = current.state;
    $("#runState").dataset.state = current.state;
    $("#logMeta").textContent = [
      current.place && display(current.place), current.mode, "LLM 请求 " + current.requests + " 次",
      current.elapsed != null && "耗时 " + duration(current.elapsed)
    ].filter(Boolean).join("  ·  ");
    if (reset) current.steps.forEach(renderStep);
    else if (changed) renderStep(changed, current.steps.indexOf(changed));
  }

  function record(entry) {
    if (entry.event === "analysis.start") {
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
      else clear.disabled = history.some(hasPending);
    }
    persist();
  }

  selector.addEventListener("change", () => {
    current = history.find((run) => run.id === selector.value);
    message.textContent = "";
    showRun();
  });
  mask.addEventListener("change", () => showRun());
  $("#currentLog").addEventListener("click", () => {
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
