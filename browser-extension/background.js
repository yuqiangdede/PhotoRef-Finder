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
  if (!imageUrl) return { status: "error", message: "缺少图片地址", requestId };

  logStep(requestId, "collect.start", { imageUrl, pageUrl });
  try {
    const file = await resolveImageFile(payload, requestId);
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

function buildMetadata(pageUrl, token) {
  return {
    title: "浏览器收藏作品",
    photographer: "未知",
    description: "通过浏览器插件收藏的经典摄影作品",
    sourceUrl: pageUrl || "",
    copyrightStatus: "待确认",
    manualTags: { categorized: {}, customs: [] },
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

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    base64ToArrayBuffer,
    buildMetadata,
    buildFileFromBinaryPayload,
    buildFileFromDataUrl,
    detectSourceKind,
    fileNameFromUrl,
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
