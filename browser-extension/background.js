const API_BASE_URL = "http://127.0.0.1:8080";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const SUPPORTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const UNSUPPORTED_TYPES = new Set(["image/gif", "image/svg+xml", "image/avif"]);

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "COLLECT_IMAGE") return false;

    collectImage(message.payload)
      .then(sendResponse)
      .catch(async (error) => {
        const errorMessage = formatError(error);
        await rememberRetry(message.payload?.imageUrl, errorMessage);
        sendResponse({ status: "error", message: errorMessage });
      });

    return true;
  });
}

async function collectImage(payload) {
  const imageUrl = payload?.imageUrl;
  const pageUrl = payload?.pageUrl;
  const requestId = createRequestId();
  const startedAt = Date.now();
  if (!isHttpUrl(imageUrl)) return { status: "error", message: "仅支持 HTTP/HTTPS 图片", requestId };

  logStep(requestId, "collect.start", { imageUrl, pageUrl });
  try {
    const file = await fetchImageFile(imageUrl, pageUrl, requestId);
    const analysis = await postAnalyze(file, requestId);
    const metadata = buildMetadata(pageUrl, analysis.token);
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

async function fetchImageFile(imageUrl, pageUrl, requestId) {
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

function buildMetadata(pageUrl, token) {
  return {
    title: "浏览器收藏作品",
    photographer: "未知",
    description: "通过浏览器插件收藏的经典摄影作品",
    sourceUrl: pageUrl || "",
    copyrightStatus: "待确认",
    manualTags: {},
    analysisToken: token,
  };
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

if (typeof module !== "undefined" && module.exports) {
  module.exports = { buildMetadata, normalizeContentType, sniffBlobType, fileNameFromUrl };
}

async function rememberRetry(imageUrl, message, requestId) {
  if (typeof chrome === "undefined" || !chrome.storage?.session || !imageUrl) return;
  if (message) {
    await chrome.storage.session.set({ [`retry:${imageUrl}`]: { message, requestId, updatedAt: Date.now() } });
  } else {
    await chrome.storage.session.remove(`retry:${imageUrl}`);
  }
}
