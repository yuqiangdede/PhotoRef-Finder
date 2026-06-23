const API_BASE_URL = "http://127.0.0.1:8080";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const SUPPORTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const UNSUPPORTED_TYPES = new Set(["image/gif", "image/svg+xml", "image/avif"]);
const X_TASK_KEY = "xBatchTask";
const X_TASK_VERSION = 1;
const X_DEFAULT_LIMIT = 500;
const X_MAX_LIMIT = 5000;
const X_HEARTBEAT_STALE_MS = 120_000;
let xCollectionQueue = Promise.resolve();

if (typeof importScripts === "function") importScripts("x-adapter.js");

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const handlers = {
      COLLECT_IMAGE: () => collectImage(message.payload),
      X_TASK_START: () => startXTask(message.payload),
      X_TASK_PAUSE: () => setXTaskStatus("paused", "任务已暂停"),
      X_TASK_RESUME: () => resumeXTask(),
      X_TASK_CANCEL: () => setXTaskStatus("canceled", "任务已取消"),
      X_TASK_GET: () => getXTaskForDisplay(),
      X_TASK_RETRY_FAILURES: () => retryXTaskFailures(),
      X_TASK_HEARTBEAT: () => heartbeatXTask(sender.tab?.id),
      X_MEDIA_COLLECT: () => collectXTaskMedia(message.payload, sender.tab?.id),
      X_TASK_COMPLETE: () => completeXTask(message.payload?.reason || "已到达可访问历史尽头"),
      X_TASK_PAGE_ERROR: () => pauseXTaskWithError(message.payload?.message || "X 页面无法继续采集"),
    };
    const handler = handlers[message?.type];
    if (!handler) return false;

    Promise.resolve()
      .then(handler)
      .then(sendResponse)
      .catch(async (error) => {
        const errorMessage = formatError(error);
        if (message?.type === "COLLECT_IMAGE") await rememberRetry(message.payload?.imageUrl, errorMessage);
        sendResponse({ status: "error", message: errorMessage });
      });
    return true;
  });

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    pauseXTaskForClosedTab(tabId).catch(() => {});
  });
  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo) => {
    if (changeInfo.url) pauseXTaskForNavigation(tabId, changeInfo.url).catch(() => {});
  });
}

async function collectImage(payload) {
  const imageUrl = payload?.imageUrl;
  const pageUrl = payload?.pageUrl;
  const requestId = createRequestId();
  const startedAt = Date.now();
  if (!imageUrl) return { status: "error", message: "缺少图片地址", requestId };

  logStep(requestId, "collect.start", { imageUrl, pageUrl });
  try {
    const file = await resolveImageFile(payload, requestId);
    const analysis = await postAnalyze(file, requestId);
    const metadata = buildMetadata(pageUrl, analysis.token, payload?.metadata);
    const result = await postAdd(file, metadata, requestId);

    if (result.status === "duplicate") await rememberRetry(imageUrl, null);
    if (result.status === "success") await rememberRetry(imageUrl, null);
    logStep(requestId, "collect.complete", { status: result.status, elapsedMs: Date.now() - startedAt });
    return { ...result, requestId };
  } catch (error) {
    const errorMessage = formatError(error);
    console.error(`[PhotoRef][${requestId}] collect.failed`, {
      message: errorMessage,
      imageUrl,
      pageUrl,
      elapsedMs: Date.now() - startedAt,
      error,
    });
    await rememberRetry(imageUrl, `${errorMessage} [${requestId}]`, requestId);
    return { status: "error", message: errorMessage, requestId };
  }
}

async function resolveImageFile(payload, requestId) {
  const imageUrl = payload?.imageUrl;
  const sourceKind = detectSourceKind(imageUrl);
  if (payload?.imageDataBase64) {
    return buildFileFromBinaryPayload(payload.imageDataBase64, imageUrl, payload?.imageType);
  }
  if (payload?.imageData) {
    return buildFileFromBinaryPayload(payload.imageData, imageUrl, payload?.imageType);
  }
  if (sourceKind === "data") {
    return buildFileFromDataUrl(imageUrl);
  }
  if (sourceKind === "blob") {
    throw new Error("blob 图片需要先在页面上下文中解析为文件后再上传");
  }
  return fetchRemoteImageFile(imageUrl, payload?.pageUrl, requestId);
}

async function fetchRemoteImageFile(imageUrl, pageUrl, requestId) {
  if (!isHttpUrl(imageUrl)) throw new Error("仅支持 HTTP/HTTPS、blob 和 data 图片");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);

  try {
    const response = await fetch(imageUrl, {
      credentials: "omit",
      referrer: isHttpUrl(pageUrl) ? pageUrl : undefined,
      signal: controller.signal,
    });
    logStep(requestId, "image.download.response", {
      status: response.status,
      contentType: response.headers.get("Content-Type"),
      contentLength: response.headers.get("Content-Length"),
    });

    if (!response.ok) throw new Error(`图片下载失败（${response.status}）`);

    const contentType = normalizeContentType(response.headers.get("Content-Type"));
    if (UNSUPPORTED_TYPES.has(contentType)) throw new Error(formatUnsupportedType(contentType));

    const blob = await response.blob();
    if (!blob.size) throw new Error("图片文件为空");
    if (blob.size > MAX_IMAGE_BYTES) throw new Error("图片超过 20 MB，后端不接受");

    let imageType = normalizeContentType(blob.type) || contentType;
    if (!SUPPORTED_TYPES.has(imageType)) {
      imageType = await sniffBlobType(blob);
    }
    if (!SUPPORTED_TYPES.has(imageType)) {
      throw new Error("仅支持 JPEG、PNG、WebP 图片；GIF、SVG、AVIF 暂不支持");
    }

    const name = fileNameFromUrl(imageUrl, imageType);
    logStep(requestId, "image.download.complete", { name, type: imageType, size: blob.size });
    return new File([blob], name, { type: imageType });
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("图片下载超时，请重试");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function buildFileFromBinaryPayload(imageData, imageUrl, imageType) {
  const bytes = await normalizeBinaryPayload(imageData);
  if (!bytes.byteLength) throw new Error("图片文件为空");
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("图片超过 20 MB，后端不接受");

  const blob = new Blob([bytes], { type: normalizeContentType(imageType) });
  let resolvedType = normalizeContentType(imageType) || normalizeContentType(blob.type) || await sniffBlobType(blob);
  if (!SUPPORTED_TYPES.has(resolvedType)) {
    throw new Error("仅支持 JPEG、PNG、WebP 图片；GIF、SVG、AVIF 暂不支持");
  }

  const name = fileNameFromUrl(imageUrl, resolvedType);
  return new File([bytes], name, { type: resolvedType });
}

async function buildFileFromDataUrl(dataUrl) {
  const parsed = parseDataUrl(dataUrl);
  return buildFileFromBinaryPayload(parsed.bytes, dataUrl, parsed.type);
}

function parseDataUrl(value) {
  if (typeof value !== "string" || !value.startsWith("data:")) {
    throw new Error("无效的 data 图片地址");
  }

  const commaIndex = value.indexOf(",");
  if (commaIndex < 0) throw new Error("无效的 data 图片地址");

  const meta = value.slice(5, commaIndex);
  const data = value.slice(commaIndex + 1);
  const segments = meta.split(";").filter(Boolean);
  const isBase64 = segments.includes("base64");
  const mime = segments.find((segment) => segment !== "base64") || "";

  let bytes;
  if (isBase64) {
    const binary = atob(data);
    const output = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) output[i] = binary.charCodeAt(i);
    bytes = output.buffer;
  } else {
    const decoded = decodeURIComponent(data.replace(/\+/g, "%20"));
    bytes = new TextEncoder().encode(decoded).buffer;
  }

  return { bytes, type: normalizeContentType(mime) };
}

async function normalizeBinaryPayload(imageData) {
  if (imageData instanceof ArrayBuffer) return imageData;
  if (ArrayBuffer.isView(imageData)) {
    return imageData.buffer.slice(imageData.byteOffset, imageData.byteOffset + imageData.byteLength);
  }
  if (imageData instanceof Blob) {
    return imageData.arrayBuffer();
  }
  if (typeof imageData === "string") {
    return base64ToArrayBuffer(imageData);
  }
  if (imageData && typeof imageData === "object") {
    if (typeof imageData.base64 === "string") return base64ToArrayBuffer(imageData.base64);
    if (Array.isArray(imageData.data)) return Uint8Array.from(imageData.data).buffer;
    if (Object.keys(imageData).length === 0) throw new Error("图片二进制数据在扩展消息传递中丢失，请刷新页面后重试");
  }
  throw new Error("图片二进制数据无效");
}

function base64ToArrayBuffer(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function postAnalyze(file, requestId) {
  const form = new FormData();
  form.append("image", file, file.name);

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/photos/analyze`, {
      method: "POST",
      headers: { "X-PhotoRef-Request-Id": requestId },
      body: form,
    });
  } catch (_error) {
    throw new Error("无法连接本机后端，请先启动 127.0.0.1:8080");
  }

  logStep(requestId, "analyze.response", { status: response.status, contentType: response.headers.get("Content-Type") });
  if (!response.ok) throw new Error(await readErrorMessage(response, "分析失败", requestId));

  const payload = await response.json();
  if (!payload?.token) throw new Error("分析响应缺少 token，请重试");
  logStep(requestId, "analyze.complete", { token: maskToken(payload.token), modelId: payload.modelId });
  return payload;
}

async function postAdd(file, metadata, requestId) {
  const form = new FormData();
  form.append("image", file, file.name);
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/photos`, {
      method: "POST",
      headers: { "X-PhotoRef-Request-Id": requestId },
      body: form,
    });
  } catch (_error) {
    throw new Error("无法连接本机后端，请先启动 127.0.0.1:8080");
  }

  logStep(requestId, "save.response", { status: response.status, contentType: response.headers.get("Content-Type") });
  if (response.status === 201 || response.ok) return { status: "success" };
  if (response.status === 409) return { status: "duplicate", message: await readErrorMessage(response, "已存在", requestId) };
  throw new Error(await readErrorMessage(response, "保存失败", requestId));
}

function buildMetadata(pageUrl, token, overrides = {}) {
  const metadata = {
    title: "浏览器收藏作品",
    photographer: "未知",
    description: "通过浏览器插件收藏的经典摄影作品",
    sourceUrl: pageUrl || "",
    copyrightStatus: "待确认",
    manualTags: { categorized: {}, customs: [] },
    analysisToken: token,
  };
  for (const key of ["title", "photographer", "description", "sourceUrl", "copyrightStatus"]) {
    if (typeof overrides?.[key] === "string" && overrides[key].trim()) metadata[key] = overrides[key].trim();
  }
  return metadata;
}

async function readErrorMessage(response, fallback, requestId) {
  const statusText = response.status ? `（${response.status}）` : "";
  const text = await response.text().catch(() => "");
  logStep(requestId, "api.error-body", { status: response.status, body: text.slice(0, 1000) });
  try {
    const payload = JSON.parse(text);
    return payload?.message || `${fallback}${statusText}`;
  } catch (_error) {
    return text || `${fallback}${statusText}`;
  }
}

function createRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `ext-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function logStep(requestId, step, details = {}) {
  console.info(`[PhotoRef][${requestId}] ${step}`, details);
}

function maskToken(token) {
  return token ? `${token.slice(0, 8)}...` : "";
}

async function sniffBlobType(blob) {
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (startsWithBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (
    header.length >= 12 &&
    startsWithAscii(header, 0, "RIFF") &&
    startsWithAscii(header, 8, "WEBP")
  ) return "image/webp";
  if (startsWithAscii(header, 0, "GIF")) return "image/gif";
  return "";
}

function fileNameFromUrl(imageUrl, imageType) {
  const extension = imageType === "image/png" ? "png" : imageType === "image/webp" ? "webp" : "jpg";
  try {
    const url = new URL(imageUrl);
    const rawName = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
    const cleanName = rawName.replace(/[\\/:*?\"<>|]+/g, "-").trim();
    if (cleanName && /\.(jpe?g|png|webp)$/i.test(cleanName)) return cleanName;
  } catch (_error) {
    // Fall through to generated name.
  }
  return `photoref-${Date.now()}.${extension}`;
}

function normalizeContentType(value) {
  return (value || "").split(";")[0].trim().toLowerCase();
}

function detectSourceKind(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "blob:") return "blob";
    if (url.protocol === "data:") return "data";
    if (url.protocol === "http:" || url.protocol === "https:") return "http";
  } catch (_error) {
    return "";
  }
  return "";
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (_error) {
    return false;
  }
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

function formatUnsupportedType(type) {
  if (type === "image/gif") return "GIF 暂不支持，请选择 JPEG、PNG 或 WebP";
  if (type === "image/svg+xml") return "SVG 暂不支持，请选择 JPEG、PNG 或 WebP";
  if (type === "image/avif") return "AVIF 暂不支持，请选择 JPEG、PNG 或 WebP";
  return "仅支持 JPEG、PNG、WebP 图片";
}

function formatError(error) {
  return error?.message || "收藏失败，请重试";
}

async function startXTask(payload) {
  const profile = getXAdapter().normalizeXProfile(payload?.profileUrl || payload?.handle);
  const limit = normalizeXLimit(payload?.limit);
  const now = Date.now();
  const task = {
    version: X_TASK_VERSION,
    id: `x-${now}`,
    handle: profile.handle,
    profileUrl: profile.profileUrl,
    mediaUrl: profile.mediaUrl,
    limit,
    status: "starting",
    message: "正在打开 X Media 页面…",
    tabId: null,
    seenKeys: [],
    completedKeys: [],
    failures: [],
    counts: { discovered: 0, success: 0, duplicate: 0, failed: 0 },
    createdAt: now,
    updatedAt: now,
    heartbeatAt: now,
  };
  await saveXTask(task);
  return openXTaskTab(task);
}

async function resumeXTask() {
  const task = await requireXTask();
  if (["completed", "canceled"].includes(task.status)) throw new Error("该任务已经结束，请创建新任务");
  task.status = "starting";
  task.message = "正在恢复 X Media 页面…";
  task.updatedAt = Date.now();
  await saveXTask(task);
  return openXTaskTab(task);
}

async function openXTaskTab(task) {
  let tab = null;
  if (task.tabId) {
    try {
      tab = await chrome.tabs.get(task.tabId);
      await chrome.tabs.update(task.tabId, { url: task.mediaUrl, active: true });
    } catch (_error) {
      tab = null;
    }
  }
  if (!tab) tab = await chrome.tabs.create({ url: task.mediaUrl, active: true });

  task.tabId = tab.id;
  task.updatedAt = Date.now();
  await saveXTask(task);
  await waitForTabReady(tab.id, task.mediaUrl);

  task.status = "running";
  task.message = "正在扫描原创图片帖";
  task.heartbeatAt = Date.now();
  task.updatedAt = Date.now();
  await saveXTask(task);
  await chrome.tabs.sendMessage(tab.id, { type: "X_CRAWL_START", payload: publicXTask(task) });
  return { status: "success", task: publicXTask(task) };
}

function waitForTabReady(tabId, expectedUrl) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error("X 页面加载超时，请稍后继续")), 45_000);
    const finish = (error) => {
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(listener);
      error ? reject(error) : resolve();
    };
    const listener = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      if (!String(tab.url || "").startsWith(expectedUrl)) return;
      finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete" && String(tab.url || "").startsWith(expectedUrl)) finish();
    }).catch(() => {});
  });
}

async function setXTaskStatus(status, message) {
  const task = await requireXTask();
  task.status = status;
  task.message = message;
  task.updatedAt = Date.now();
  await saveXTask(task);
  if (task.tabId) chrome.tabs.sendMessage(task.tabId, { type: "X_CRAWL_STOP", payload: { status } }).catch(() => {});
  return { status: "success", task: publicXTask(task) };
}

async function heartbeatXTask(tabId) {
  const task = await requireXTask();
  if (task.tabId !== tabId || task.status !== "running") return { status: "stop", task: publicXTask(task) };
  task.heartbeatAt = Date.now();
  task.updatedAt = Date.now();
  await saveXTask(task, false);
  return { status: "continue", task: publicXTask(task) };
}

async function collectXTaskMedia(payload, tabId, retryFailure = false) {
  const queued = xCollectionQueue.then(() => performXTaskMediaCollection(payload, tabId, retryFailure));
  xCollectionQueue = queued.catch(() => {});
  return queued;
}

async function performXTaskMediaCollection(payload, tabId, retryFailure = false) {
  const task = await requireXTask();
  if (!retryFailure && (task.status !== "running" || task.tabId !== tabId)) {
    return { status: "stop", task: publicXTask(task) };
  }
  const item = validateXMediaItem(payload?.item, task.handle);
  const seen = new Set(task.seenKeys);
  const completed = new Set(task.completedKeys);
  if (completed.has(item.key)) return { status: "skipped", task: publicXTask(task) };
  if (!seen.has(item.key)) {
    if (seen.size >= task.limit) {
      await markXTaskComplete(task, "已达到采集上限");
      return { status: "stop", task: publicXTask(task) };
    }
    task.seenKeys.push(item.key);
    task.counts.discovered = task.seenKeys.length;
    task.updatedAt = Date.now();
    await saveXTask(task);
  }

  const result = await collectWithRetries({
    imageUrl: item.imageUrl,
    pageUrl: item.postUrl,
    referrer: item.postUrl,
    sourceKind: "http",
    imageDataBase64: payload?.imageDataBase64,
    imageType: payload?.imageType,
    metadata: {
      title: "X 摄影作品",
      photographer: `@${task.handle}`,
      description: `来自 @${task.handle} 的 X 摄影作品`,
      sourceUrl: item.postUrl,
      copyrightStatus: "待确认",
    },
  });

  const latest = await requireXTask();
  latest.failures = latest.failures.filter((failure) => failure.item.key !== item.key);
  if (result.status === "success" || result.status === "duplicate") {
    if (!latest.completedKeys.includes(item.key)) {
      latest.completedKeys.push(item.key);
      latest.counts[result.status] += 1;
    }
  } else {
    latest.failures.push({ item, message: result.message || "收藏失败", attempts: 3, updatedAt: Date.now() });
  }
  latest.counts.failed = latest.failures.length;
  latest.heartbeatAt = Date.now();
  latest.updatedAt = Date.now();
  if (latest.seenKeys.length >= latest.limit && latest.status === "running") {
    latest.status = "completed";
    latest.message = "已达到采集上限";
    latest.completedAt = Date.now();
  }
  await saveXTask(latest);
  return { ...result, stop: latest.status !== "running", task: publicXTask(latest) };
}

async function collectWithRetries(payload) {
  let result = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    result = await collectImage(payload);
    if (result.status !== "error") return result;
    if (attempt < 3) await delay(750 * (2 ** (attempt - 1)));
  }
  return result || { status: "error", message: "收藏失败" };
}

async function retryXTaskFailures() {
  const task = await requireXTask();
  if (!task.failures.length) return { status: "success", task: publicXTask(task) };
  const previousStatus = task.status;
  task.status = "retrying";
  task.message = `正在重试 ${task.failures.length} 个失败项…`;
  await saveXTask(task);

  const failures = [...task.failures];
  for (const failure of failures) {
    await collectXTaskMedia({ item: failure.item }, task.tabId, true);
  }
  const latest = await requireXTask();
  latest.status = previousStatus === "completed" && latest.failures.length === 0 ? "completed" : "paused";
  latest.message = latest.failures.length ? `仍有 ${latest.failures.length} 项失败` : "失败项已重试完成";
  await saveXTask(latest);
  return { status: "success", task: publicXTask(latest) };
}

async function completeXTask(reason) {
  const task = await requireXTask();
  if (task.status !== "running") return { status: "success", task: publicXTask(task) };
  await markXTaskComplete(task, reason);
  return { status: "success", task: publicXTask(task) };
}

async function markXTaskComplete(task, reason) {
  task.status = "completed";
  task.message = reason;
  task.completedAt = Date.now();
  task.updatedAt = Date.now();
  await saveXTask(task);
}

async function pauseXTaskWithError(message) {
  const task = await requireXTask();
  task.status = "paused";
  task.message = message;
  task.updatedAt = Date.now();
  await saveXTask(task);
  return { status: "success", task: publicXTask(task) };
}

async function pauseXTaskForClosedTab(tabId) {
  const task = await getXTask();
  if (!task || task.status !== "running" || task.tabId !== tabId) return;
  task.status = "paused";
  task.message = "X 页面已关闭，可手动继续";
  task.updatedAt = Date.now();
  await saveXTask(task);
}

async function pauseXTaskForNavigation(tabId, url) {
  const task = await getXTask();
  if (!task || task.status !== "running" || task.tabId !== tabId || String(url).startsWith(task.mediaUrl)) return;
  task.status = "paused";
  task.message = "X 页面已离开 Media 页，可手动继续";
  task.updatedAt = Date.now();
  await saveXTask(task);
}

async function getXTaskForDisplay() {
  const task = await getXTask();
  if (!task) return { status: "success", task: null };
  if (task.status === "running" && Date.now() - task.heartbeatAt > X_HEARTBEAT_STALE_MS) {
    task.status = "paused";
    task.message = "页面已关闭或采集中断，可手动继续";
    await saveXTask(task);
  }
  return { status: "success", task: publicXTask(task) };
}

async function getXTask() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
  const stored = await chrome.storage.local.get(X_TASK_KEY);
  return stored?.[X_TASK_KEY] || null;
}

async function requireXTask() {
  const task = await getXTask();
  if (!task) throw new Error("没有可用的 X 批量采集任务");
  return task;
}

async function saveXTask(task, broadcast = true) {
  await chrome.storage.local.set({ [X_TASK_KEY]: task });
  if (broadcast) chrome.runtime.sendMessage({ type: "X_TASK_PROGRESS", payload: publicXTask(task) }).catch(() => {});
}

function publicXTask(task) {
  if (!task) return null;
  return {
    version: task.version,
    id: task.id,
    handle: task.handle,
    profileUrl: task.profileUrl,
    mediaUrl: task.mediaUrl,
    limit: task.limit,
    status: task.status,
    message: task.message,
    counts: { ...task.counts },
    failures: task.failures.map((failure) => ({ key: failure.item.key, message: failure.message })),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function validateXMediaItem(item, expectedHandle) {
  if (!item?.key || !item?.imageUrl || !item?.postUrl) throw new Error("X 媒体数据不完整");
  if (String(item.handle).toLowerCase() !== String(expectedHandle).toLowerCase()) throw new Error("媒体作者与任务账号不一致");
  const imageUrl = getXAdapter().normalizeXMediaUrl(item.imageUrl);
  const status = getXAdapter().parseOwnedStatusUrl(item.postUrl, expectedHandle);
  if (!status) throw new Error("帖子链接不属于目标账号");
  return { ...item, imageUrl, postUrl: status.postUrl, postId: status.postId };
}

function normalizeXLimit(value) {
  const number = Number(value ?? X_DEFAULT_LIMIT);
  if (!Number.isInteger(number) || number < 1 || number > X_MAX_LIMIT) {
    throw new Error(`采集上限必须是 1–${X_MAX_LIMIT} 的整数`);
  }
  return number;
}

function getXAdapter() {
  const adapter = globalThis.PhotoRefXAdapter;
  if (!adapter) throw new Error("X 页面适配器未加载");
  return adapter;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    base64ToArrayBuffer,
    buildMetadata,
    buildFileFromBinaryPayload,
    buildFileFromDataUrl,
    detectSourceKind,
    fileNameFromUrl,
    normalizeXLimit,
    normalizeContentType,
    parseDataUrl,
    sniffBlobType,
  };
}

async function rememberRetry(imageUrl, message, requestId) {
  if (typeof chrome === "undefined" || !chrome.storage?.session || !imageUrl) return;
  if (message) {
    await chrome.storage.session.set({ [`retry:${imageUrl}`]: { message, requestId, updatedAt: Date.now() } });
  } else {
    await chrome.storage.session.remove(`retry:${imageUrl}`);
  }
}
