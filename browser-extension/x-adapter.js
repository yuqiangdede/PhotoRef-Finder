(function initXAdapter(global) {
  const PROFILE_PATTERN = /^\/?([A-Za-z0-9_]{1,15})(?:\/(?:media)?)?\/?$/;
  const RESERVED_PATHS = new Set(["home", "explore", "notifications", "messages", "i", "search", "settings"]);

  function normalizeXProfile(value) {
    const raw = String(value || "").trim();
    if (!raw) throw new Error("请输入 X 账号主页链接");

    let handle;
    if (/^@?[A-Za-z0-9_]{1,15}$/.test(raw)) {
      handle = raw.replace(/^@/, "");
    } else {
      let url;
      try {
        url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
      } catch (_error) {
        throw new Error("请输入有效的 x.com 账号链接");
      }
      if (!/(^|\.)x\.com$/i.test(url.hostname) && !/(^|\.)twitter\.com$/i.test(url.hostname)) {
        throw new Error("首版仅支持 x.com 账号");
      }
      const match = url.pathname.match(PROFILE_PATTERN);
      if (!match) throw new Error("请输入 X 账号主页链接，例如 https://x.com/JordHammond");
      handle = match[1];
    }

    if (RESERVED_PATHS.has(handle.toLowerCase())) throw new Error("该链接不是 X 账号主页");
    return {
      handle,
      profileUrl: `https://x.com/${handle}`,
      mediaUrl: `https://x.com/${handle}/media`,
    };
  }

  function normalizeXMediaUrl(value) {
    const url = new URL(value);
    if (url.hostname.toLowerCase() !== "pbs.twimg.com" || !url.pathname.startsWith("/media/")) {
      throw new Error("不是 X 媒体图片地址");
    }
    url.searchParams.set("name", "orig");
    return url.toString();
  }

  function parseOwnedStatusUrl(href, handle) {
    if (!href) return null;
    let url;
    try {
      url = new URL(href, "https://x.com");
    } catch (_error) {
      return null;
    }
    const match = url.pathname.match(/^\/([^/]+)\/status\/(\d+)/i);
    if (!match || match[1].toLowerCase() !== String(handle).toLowerCase()) return null;
    return { postId: match[2], postUrl: `https://x.com/${match[1]}/status/${match[2]}` };
  }

  function extractXMedia(root, handle) {
    const items = [];
    const emitted = new Set();
    const mediaImages = Array.from(root?.querySelectorAll?.('img[src*="pbs.twimg.com/media/"]') || []);

    for (const image of mediaImages) {
      const linkedStatus = findImageStatus(image, handle);
      if (!linkedStatus) continue;
      const src = image.currentSrc || image.src || image.getAttribute?.("src");
      let imageUrl;
      try {
        imageUrl = normalizeXMediaUrl(src);
      } catch (_error) {
        continue;
      }
      const photoIndex = linkedStatus.photoIndex ?? mediaIdFromUrl(imageUrl);
      const key = `${linkedStatus.postId}:${photoIndex}`;
      if (emitted.has(key)) continue;
      emitted.add(key);
      items.push({ key, imageUrl, postId: linkedStatus.postId, postUrl: linkedStatus.postUrl, handle });
    }

    if (items.length) return items;

    // Compatibility fallback for simplified DOM fixtures and older X layouts.
    const articles = Array.from(root?.querySelectorAll?.('article[data-testid="tweet"], article') || []);

    for (const article of articles) {
      const anchors = Array.from(article.querySelectorAll?.("a[href]") || []);
      const ownedStatus = anchors.map((anchor) => parseOwnedStatusUrl(anchor.href || anchor.getAttribute?.("href"), handle)).find(Boolean);
      if (!ownedStatus) continue;

      const images = Array.from(article.querySelectorAll?.('img[src*="pbs.twimg.com/media/"]') || []);
      const postUrls = new Set();
      for (const image of images) {
        const src = image.currentSrc || image.src || image.getAttribute?.("src");
        try {
          postUrls.add(normalizeXMediaUrl(src));
        } catch (_error) {
          // Ignore avatars, emoji, and non-media assets.
        }
      }

      let imageIndex = 0;
      for (const image of images) {
        const mediaLink = image.closest?.("a[href]");
        const linkedStatus = mediaLink ? parseOwnedStatusUrl(mediaLink.href || mediaLink.getAttribute?.("href"), handle) : ownedStatus;
        if (!linkedStatus || linkedStatus.postId !== ownedStatus.postId) continue;
        const src = image.currentSrc || image.src || image.getAttribute?.("src");
        let imageUrl;
        try {
          imageUrl = normalizeXMediaUrl(src);
        } catch (_error) {
          continue;
        }
        if (!postUrls.has(imageUrl)) continue;
        postUrls.delete(imageUrl);
        const key = `${ownedStatus.postId}:${imageIndex}`;
        imageIndex += 1;
        if (emitted.has(key)) continue;
        emitted.add(key);
        items.push({ key, imageUrl, postId: ownedStatus.postId, postUrl: ownedStatus.postUrl, handle });
      }
    }
    return items;
  }

  function findImageStatus(image, handle) {
    const directLink = image.closest?.('a[href*="/status/"]');
    const direct = parseOwnedPhotoUrl(directLink?.href || directLink?.getAttribute?.("href"), handle);
    if (direct) return direct;

    let node = image.parentElement;
    for (let depth = 0; node && depth < 12; depth += 1, node = node.parentElement) {
      const links = Array.from(node.querySelectorAll?.('a[href*="/status/"]') || []);
      const owned = links
        .map((link) => parseOwnedPhotoUrl(link.href || link.getAttribute?.("href"), handle))
        .find(Boolean);
      if (owned) return owned;
      if (node.matches?.("article")) break;
    }
    return null;
  }

  function parseOwnedPhotoUrl(href, handle) {
    const status = parseOwnedStatusUrl(href, handle);
    if (!status) return null;
    let url;
    try {
      url = new URL(href, "https://x.com");
    } catch (_error) {
      return status;
    }
    const photoMatch = url.pathname.match(/\/photo\/(\d+)/i);
    return { ...status, photoIndex: photoMatch ? Math.max(0, Number(photoMatch[1]) - 1) : null };
  }

  function mediaIdFromUrl(value) {
    try {
      const name = new URL(value).pathname.split("/").filter(Boolean).pop();
      return name ? `media-${name}` : "media-0";
    } catch (_error) {
      return "media-0";
    }
  }

  function inspectXPage(root, handle) {
    const query = (selector) => Array.from(root?.querySelectorAll?.(selector) || []);
    const statusLinks = query('a[href*="/status/"]');
    return {
      articles: query('article[data-testid="tweet"], article').length,
      mediaImages: query('img[src*="pbs.twimg.com/media/"]').length,
      statusLinks: statusLinks.length,
      ownedStatusLinks: statusLinks.filter((link) => parseOwnedStatusUrl(link.href || link.getAttribute?.("href"), handle)).length,
      timelineMarkers: query('main, [data-testid="primaryColumn"]').length,
    };
  }

  function detectXPageProblem(root) {
    const text = String(root?.body?.innerText || root?.innerText || "");
    if (/登录 X|登录到 X|Log in to X|Sign in to X/i.test(text)) return "请先在当前浏览器登录 X";
    if (/这些帖子受到保护|These posts are protected/i.test(text)) return "该账号为私密账号，无法采集";
    if (/此账号不存在|This account doesn.?t exist|Account suspended|账号已被冻结/i.test(text)) return "账号不存在或已被冻结";
    if (/超过频率限制|rate limit exceeded|Something went wrong\. Try reloading/i.test(text)) return "X 页面暂时受限，请稍后继续";
    return "";
  }

  const api = { detectXPageProblem, extractXMedia, inspectXPage, normalizeXMediaUrl, normalizeXProfile, parseOwnedStatusUrl };
  global.PhotoRefXAdapter = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
