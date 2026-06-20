const MIN_WIDTH = 160;
const MIN_HEIGHT = 120;
const HIDE_DELAY_MS = 1500;
const UNSUPPORTED_EXTENSIONS = /\.(gif|svg|svgz|avif)(?:[?#].*)?$/i;

let host;
let button;
let activeImage;
let activeTask;
let currentState = "idle";
let hideTimer;
let repositionTimer;

initCollector();

document.addEventListener("mouseover", handleMouseOver, true);
document.addEventListener("mouseout", handleMouseOut, true);
document.addEventListener("scroll", scheduleReposition, true);
window.addEventListener("resize", scheduleReposition, true);

function initCollector() {
  host = document.createElement("div");
  host.dataset.photorefCollector = "root";

  const shadow = host.attachShadow({ mode: "closed" });
  button = document.createElement("button");
  button.type = "button";
  button.className = "pf-collect-button";
  button.textContent = "收藏到经典摄影";
  button.hidden = true;
  button.addEventListener("click", handleCollectClick);
  button.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  button.addEventListener("mouseleave", () => {
    if (currentState !== "loading" && currentState !== "error") hideLater(300);
  });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .pf-collect-button {
      position: fixed;
      z-index: 2147483647;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 32px;
      max-width: 180px;
      padding: 7px 10px;
      border: 1px solid #d9d1c2;
      border-radius: 999px;
      background: #f5f1e8;
      color: #181714;
      box-shadow: 0 8px 24px rgba(24, 23, 20, 0.22);
      font: 600 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      letter-spacing: 0.01em;
      cursor: pointer;
      pointer-events: auto;
      user-select: none;
      transition: transform 120ms ease, background 120ms ease, color 120ms ease, opacity 120ms ease;
    }
    .pf-collect-button:hover { transform: translateY(-1px); background: #fffaf0; }
    .pf-collect-button:disabled { cursor: default; opacity: 0.92; }
    .pf-collect-button[data-state="loading"] { background: #181714; color: #f5f1e8; }
    .pf-collect-button[data-state="success"] { background: #2f6f4e; color: #fffaf0; border-color: #2f6f4e; }
    .pf-collect-button[data-state="duplicate"] { background: #756f64; color: #fffaf0; border-color: #756f64; }
    .pf-collect-button[data-state="error"] { background: #9f4b32; color: #fffaf0; border-color: #9f4b32; }
    .pf-collect-button[data-state="loading"]::before {
      content: "";
      width: 12px;
      height: 12px;
      border: 2px solid currentColor;
      border-top-color: transparent;
      border-radius: 999px;
      animation: pf-spin 780ms linear infinite;
    }
    @keyframes pf-spin { to { transform: rotate(360deg); } }
  `;

  shadow.append(style, button);
  document.documentElement.appendChild(host);
}

function handleMouseOver(event) {
  const image = findImage(event.target);
  if (!image) return;

  const eligible = getEligibleImage(image);
  if (!eligible.ok) return;

  clearTimeout(hideTimer);
  activeImage = image;
  activeTask = {
    imageUrl: eligible.src,
    pageUrl: location.href,
    referrer: location.href,
  };
  setButtonState("idle");
  showButton(image);
}

function handleMouseOut(event) {
  if (!activeImage || currentState === "loading" || currentState === "error") return;
  const related = event.relatedTarget;
  if (related && (related === activeImage || activeImage.contains(related))) return;
  if (related && host.contains?.(related)) return;
  hideLater(300);
}

async function handleCollectClick(event) {
  event.preventDefault();
  event.stopPropagation();
  if (!activeTask || currentState === "loading") return;

  setButtonState("loading");
  try {
    const response = await chrome.runtime.sendMessage({ type: "COLLECT_IMAGE", payload: activeTask });
    if (response?.status === "success") {
      setButtonState("success", `请求 ID：${response.requestId || "未知"}`);
      hideLater(HIDE_DELAY_MS);
    } else if (response?.status === "duplicate") {
      setButtonState("duplicate", response.message);
      hideLater(HIDE_DELAY_MS);
    } else {
      const message = response?.message || "收藏失败，请重试";
      const requestId = response?.requestId ? ` [${response.requestId}]` : "";
      setButtonState("error", `${message}${requestId}`);
    }
  } catch (error) {
    setButtonState("error", error?.message || "扩展后台无响应，请重试");
  }
}

function getEligibleImage(image) {
  if (!(image instanceof HTMLImageElement)) return { ok: false, reason: "not-image" };
  if (image.closest("[data-photoref-collector]")) return { ok: false, reason: "self" };
  if (!image.naturalWidth || !image.naturalHeight) return { ok: false, reason: "not-loaded" };

  const rect = image.getBoundingClientRect();
  if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) return { ok: false, reason: "small" };

  const src = image.currentSrc || image.src;
  if (!isHttpUrl(src)) return { ok: false, reason: "unsupported-url" };
  if (UNSUPPORTED_EXTENSIONS.test(src)) return { ok: false, reason: "unsupported-format" };

  return { ok: true, src };
}

function showButton(image) {
  positionButton(image);
  button.hidden = false;
}

function positionButton(image) {
  if (!image || button.hidden) return;
  const rect = image.getBoundingClientRect();
  const top = Math.max(8, rect.top + 8);
  const left = Math.max(8, Math.min(window.innerWidth - 190, rect.right - 176));
  button.style.top = `${top}px`;
  button.style.left = `${left}px`;
}

function scheduleReposition() {
  if (!activeImage || button.hidden) return;
  clearTimeout(repositionTimer);
  repositionTimer = setTimeout(() => {
    const eligible = getEligibleImage(activeImage);
    if (!eligible.ok) {
      hideButton();
      return;
    }
    positionButton(activeImage);
  }, 50);
}

function setButtonState(state, message) {
  currentState = state;
  button.dataset.state = state;
  button.disabled = state === "loading";
  button.title = message || "";

  if (state === "loading") button.textContent = "收藏中…";
  else if (state === "success") button.textContent = "收藏成功";
  else if (state === "duplicate") button.textContent = "已存在";
  else if (state === "error") button.textContent = message ? `失败：${message}` : "重试";
  else button.textContent = "收藏到经典摄影";
}

function hideLater(delay) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideButton, delay);
}

function hideButton() {
  if (currentState === "loading") return;
  button.hidden = true;
  activeImage = null;
  if (currentState !== "error") activeTask = null;
  setButtonState("idle");
}

function findImage(target) {
  if (!(target instanceof Element)) return null;
  return target instanceof HTMLImageElement ? target : target.closest("img");
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (_error) {
    return false;
  }
}
