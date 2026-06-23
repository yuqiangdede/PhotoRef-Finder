const MIN_WIDTH = 160;
const MIN_HEIGHT = 120;
const HIDE_DELAY_MS = 1500;
const UNSUPPORTED_EXTENSIONS = /\.(gif|svg|svgz|avif)(?:[?#].*)?$/i;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const SUPPORTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

let host;
let button;
let activeImage;
let activeTask;
let currentState = "idle";
let hideTimer;
let repositionTimer;
let xCrawlRunning = false;
let xCrawlRunId = 0;

initCollector();

document.addEventListener("mouseover", handleMouseOver, true);
document.addEventListener("mouseout", handleMouseOut, true);
document.addEventListener("scroll", scheduleReposition, true);
window.addEventListener("resize", scheduleReposition, true);

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "X_CRAWL_START") {
      startXCrawl(message.payload).then(sendResponse).catch((error) => sendResponse({ status: "error", message: error?.message }));
      return true;
    }
    if (message?.type === "X_CRAWL_STOP") {
      xCrawlRunning = false;
      xCrawlRunId += 1;
      sendResponse({ status: "success" });
    }
    return false;
  });
}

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
    sourceKind: eligible.sourceKind,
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
    const payload = await prepareCollectPayload(activeTask);
    const response = await sendCollectMessage(payload);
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
    setButtonState("error", formatCollectError(error));
  }
}

async function prepareCollectPayload(task) {
  if (task.sourceKind === "data") return task;

  try {
    const blob = await fetchBlobFromUrl(task.imageUrl, task.pageUrl);
    return await buildBinaryPayload(task, blob);
  } catch (error) {
    if (task.sourceKind === "blob") throw error;
    return task;
  }
}

async function buildBinaryPayload(task, blob) {
  if (!blob.size) throw new Error("图片文件为空");
  if (blob.size > MAX_IMAGE_BYTES) throw new Error("图片超过 20 MB，后端不接受");

  const imageType = normalizeContentType(blob.type) || await sniffBlobType(blob);
  if (!SUPPORTED_TYPES.has(imageType)) {
    throw new Error("仅支持 JPEG、PNG、WebP 图片；GIF、SVG、AVIF 暂不支持");
  }
  return {
    ...task,
    imageDataBase64: arrayBufferToBase64(await blob.arrayBuffer()),
    imageType,
  };
}

async function fetchBlobFromUrl(imageUrl, pageUrl) {
  const response = await fetch(imageUrl, {
    credentials: "include",
    referrer: typeof pageUrl === "string" && pageUrl.startsWith("http") ? pageUrl : undefined,
  });
  if (!response.ok) throw new Error(`图片下载失败（${response.status}）`);
  return response.blob();
}

function getEligibleImage(image) {
  if (!(image instanceof HTMLImageElement)) return { ok: false, reason: "not-image" };
  if (image.closest("[data-photoref-collector]")) return { ok: false, reason: "self" };
  if (!image.naturalWidth || !image.naturalHeight) return { ok: false, reason: "not-loaded" };

  const rect = image.getBoundingClientRect();
  if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) return { ok: false, reason: "small" };

  const src = image.currentSrc || image.src;
  const sourceKind = getSourceKind(src);
  if (!sourceKind) return { ok: false, reason: "unsupported-url" };
  if (sourceKind === "http" && UNSUPPORTED_EXTENSIONS.test(src)) return { ok: false, reason: "unsupported-format" };

  return { ok: true, src, sourceKind };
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

async function sendCollectMessage(payload) {
  const runtime = getExtensionRuntime();
  if (!runtime?.id || !runtime.sendMessage) {
    throw new Error("EXTENSION_CONTEXT_INVALIDATED");
  }

  try {
    const response = await runtime.sendMessage({ type: "COLLECT_IMAGE", payload });
    const lastError = runtime.lastError;
    if (lastError) throw new Error(lastError.message || "扩展后台无响应");
    return response;
  } catch (error) {
    if (isExtensionContextInvalidated(error)) throw new Error("EXTENSION_CONTEXT_INVALIDATED");
    throw error;
  }
}

function getExtensionRuntime() {
  if (typeof chrome !== "undefined" && chrome?.runtime) return chrome.runtime;
  if (typeof browser !== "undefined" && browser?.runtime) return browser.runtime;
  return null;
}

function isExtensionContextInvalidated(error) {
  return /extension context\s*invalidated/i.test(error?.message || "");
}

function formatCollectError(error) {
  if (error?.message === "EXTENSION_CONTEXT_INVALIDATED" || isExtensionContextInvalidated(error)) {
    return "扩展已重新加载，请刷新当前网页后重试";
  }
  return error?.message || "扩展后台无响应，请重试";
}

function getSourceKind(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return "http";
    if (url.protocol === "blob:") return "blob";
    if (url.protocol === "data:") return "data";
  } catch (_error) {
    return "";
  }
  return "";
}

function normalizeContentType(value) {
  return (value || "").split(";")[0].trim().toLowerCase();
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function sniffBlobType(blob) {
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (startsWithBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (header.length >= 12 && startsWithAscii(header, 0, "RIFF") && startsWithAscii(header, 8, "WEBP")) return "image/webp";
  if (startsWithAscii(header, 0, "GIF")) return "image/gif";
  return "";
}

function startsWithBytes(bytes, expected) {
  if (bytes.length < expected.length) return false;
  return expected.every((value, index) => bytes[index] === value);
}

function startsWithAscii(bytes, offset, text) {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

async function startXCrawl(task) {
  const adapter = globalThis.PhotoRefXAdapter;
  if (!adapter) throw new Error("X 页面适配器未加载");
  const profile = adapter.normalizeXProfile(location.href);
  if (profile.handle.toLowerCase() !== String(task?.handle || "").toLowerCase() || !/\/media\/?$/i.test(location.pathname)) {
    throw new Error("请在目标账号的 Media 页面运行批量采集");
  }
  if (xCrawlRunning) return { status: "running" };

  xCrawlRunning = true;
  const runId = ++xCrawlRunId;
  runXCrawlLoop(task, runId).catch(async (error) => {
    xCrawlRunning = false;
    await sendRuntimeMessage({ type: "X_TASK_PAGE_ERROR", payload: { message: error?.message || "X 页面采集中断" } }).catch(() => {});
  });
  return { status: "running" };
}

async function runXCrawlLoop(task, runId) {
  const adapter = globalThis.PhotoRefXAdapter;
  const sessionSeen = new Set();
  let idleRounds = 0;
  let emptyRounds = 0;
  let everFound = false;

  while (xCrawlRunning && runId === xCrawlRunId) {
    const heartbeat = await sendRuntimeMessage({ type: "X_TASK_HEARTBEAT" });
    if (heartbeat?.status !== "continue") break;

    const pageProblem = adapter.detectXPageProblem(document);
    if (pageProblem) throw new Error(pageProblem);

    const items = adapter.extractXMedia(document, task.handle);
    if (items.length) everFound = true;
    let newCount = 0;
    for (const item of items) {
      if (!xCrawlRunning || runId !== xCrawlRunId) break;
      if (sessionSeen.has(item.key)) continue;
      sessionSeen.add(item.key);
      newCount += 1;

      const prepared = await prepareCollectPayload({
        imageUrl: item.imageUrl,
        pageUrl: item.postUrl,
        referrer: item.postUrl,
        sourceKind: "http",
      });
      const response = await sendRuntimeMessage({
        type: "X_MEDIA_COLLECT",
        payload: {
          item,
          imageDataBase64: prepared.imageDataBase64,
          imageType: prepared.imageType,
        },
      });
      if (response?.status === "stop" || response?.stop) {
        xCrawlRunning = false;
        return;
      }
    }

    if (!everFound) {
      emptyRounds += 1;
      if (emptyRounds >= 20) {
        const diagnostics = adapter.inspectXPage(document, task.handle);
        console.warn("[PhotoRef][X] no media detected", diagnostics);
        throw new Error("未识别到任何原创图片。请确认 X 已登录、Media 页能正常显示图片，然后刷新页面并继续");
      }
      await wait(1500);
      continue;
    }

    idleRounds = newCount ? 0 : idleRounds + 1;
    if (idleRounds >= 8) {
      await sendRuntimeMessage({ type: "X_TASK_COMPLETE", payload: { reason: "已到达可访问历史尽头" } });
      xCrawlRunning = false;
      return;
    }

    const before = window.scrollY;
    window.scrollBy({ top: Math.max(800, Math.round(window.innerHeight * 0.88)), behavior: "smooth" });
    await wait(1600);
    if (window.scrollY === before) await wait(900);
  }
  xCrawlRunning = false;
}

function sendRuntimeMessage(message) {
  const runtime = getExtensionRuntime();
  if (!runtime?.id || !runtime.sendMessage) return Promise.reject(new Error("扩展已重新加载，请刷新 X 页面后继续"));
  return runtime.sendMessage(message);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
