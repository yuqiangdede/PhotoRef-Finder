const form = document.querySelector("#task-form");
const profileInput = document.querySelector("#profile-url");
const limitInput = document.querySelector("#limit");
const panel = document.querySelector("#progress-panel");
const errorBox = document.querySelector("#error");
const controls = {
  start: document.querySelector("#start"),
  pause: document.querySelector("#pause"),
  resume: document.querySelector("#resume"),
  retry: document.querySelector("#retry"),
  cancel: document.querySelector("#cancel"),
};

const STATUS_LABELS = {
  starting: "正在准备",
  running: "正在采集",
  retrying: "正在重试",
  paused: "已暂停",
  completed: "已完成",
  canceled: "已取消",
};

init();

async function init() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "X_TASK_PROGRESS") renderTask(message.payload);
  });
  const [response, tabs] = await Promise.all([
    send("X_TASK_GET"),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  if (!profileInput.value) prefillFromTab(tabs[0]);
  renderTask(response?.task || null);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await runAction(() => send("X_TASK_START", {
    profileUrl: profileInput.value,
    limit: Number(limitInput.value),
  }));
});

controls.pause.addEventListener("click", () => runAction(() => send("X_TASK_PAUSE")));
controls.resume.addEventListener("click", () => runAction(() => send("X_TASK_RESUME")));
controls.cancel.addEventListener("click", () => runAction(() => send("X_TASK_CANCEL")));
controls.retry.addEventListener("click", () => runAction(() => send("X_TASK_RETRY_FAILURES")));

async function runAction(action) {
  showError("");
  setBusy(true);
  try {
    const response = await action();
    if (response?.status === "error") throw new Error(response.message);
    if (response?.task) renderTask(response.task);
  } catch (error) {
    showError(error?.message || "操作失败，请重试");
  } finally {
    setBusy(false);
  }
}

function renderTask(task) {
  if (!task) {
    panel.hidden = true;
    form.hidden = false;
    return;
  }
  panel.hidden = false;
  form.hidden = false;
  profileInput.value = task.profileUrl || profileInput.value;
  limitInput.value = task.limit || 500;
  document.querySelector("#status-title").textContent = STATUS_LABELS[task.status] || task.status;
  document.querySelector("#status-message").textContent = task.message || `@${task.handle}`;
  const dot = document.querySelector("#status-dot");
  dot.className = `status-dot ${task.status}`;

  const counts = task.counts || {};
  for (const key of ["discovered", "success", "duplicate", "failed"]) {
    document.querySelector(`#${key}`).textContent = counts[key] || 0;
  }
  const progress = document.querySelector("#progress");
  progress.max = task.limit || 500;
  progress.value = counts.discovered || 0;

  const active = ["starting", "running", "retrying"].includes(task.status);
  controls.start.disabled = active;
  profileInput.disabled = active;
  limitInput.disabled = active;
  controls.pause.hidden = task.status !== "running";
  controls.resume.hidden = task.status !== "paused";
  controls.cancel.hidden = !["starting", "running", "retrying", "paused"].includes(task.status);
  controls.retry.hidden = !(counts.failed > 0) || task.status === "running" || task.status === "starting";
}

function setBusy(busy) {
  for (const button of Object.values(controls)) button.disabled = busy || button.disabled;
  if (!busy) send("X_TASK_GET").then((response) => renderTask(response?.task || null)).catch(() => {});
}

function prefillFromTab(tab) {
  try {
    const url = new URL(tab?.url || "");
    if (!/(^|\.)x\.com$/i.test(url.hostname)) return;
    const handle = url.pathname.split("/").filter(Boolean)[0];
    if (handle && /^[A-Za-z0-9_]{1,15}$/.test(handle)) profileInput.value = `https://x.com/${handle}`;
  } catch (_error) {
    // Keep the example placeholder.
  }
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

async function send(type, payload) {
  const response = await chrome.runtime.sendMessage({ type, payload });
  if (!response) throw new Error("扩展后台无响应，请重新加载扩展");
  return response;
}
