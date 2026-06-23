const assert = require("node:assert/strict");
const {
  detectXPageProblem,
  extractXMedia,
  inspectXPage,
  normalizeXMediaUrl,
  normalizeXProfile,
  parseOwnedStatusUrl,
} = require("../x-adapter.js");

function article({ anchors = [], images = [] }) {
  return {
    querySelectorAll(selector) {
      if (selector === "a[href]") return anchors.map((href) => ({ href }));
      if (selector.includes("pbs.twimg.com/media/")) return images.map((src) => ({ src, currentSrc: src }));
      return [];
    },
  };
}

function linkedImage(src, href) {
  return {
    src,
    currentSrc: src,
    closest: () => ({ href }),
  };
}

function root(articles) {
  return { querySelectorAll: () => articles };
}

const profile = normalizeXProfile("https://twitter.com/JordHammond/media");
assert.deepEqual(profile, {
  handle: "JordHammond",
  profileUrl: "https://x.com/JordHammond",
  mediaUrl: "https://x.com/JordHammond/media",
});
assert.equal(normalizeXProfile("@demo_user").mediaUrl, "https://x.com/demo_user/media");
assert.throws(() => normalizeXProfile("https://example.com/demo"), /仅支持 x.com/);
assert.throws(() => normalizeXProfile("https://x.com/home"), /不是 X 账号主页/);

assert.equal(
  normalizeXMediaUrl("https://pbs.twimg.com/media/ABC123?format=jpg&name=small"),
  "https://pbs.twimg.com/media/ABC123?format=jpg&name=orig",
);
assert.throws(() => normalizeXMediaUrl("https://pbs.twimg.com/profile_images/avatar.jpg"), /不是 X 媒体/);
assert.deepEqual(parseOwnedStatusUrl("/Demo/status/123/photo/1", "demo"), {
  postId: "123",
  postUrl: "https://x.com/Demo/status/123",
});
assert.equal(parseOwnedStatusUrl("/other/status/123", "demo"), null);

const original = article({
  anchors: ["https://x.com/JordHammond/status/100/photo/1"],
  images: [
    "https://pbs.twimg.com/media/A?format=jpg&name=small",
    "https://pbs.twimg.com/media/B?format=jpg&name=medium",
    "https://pbs.twimg.com/media/A?format=jpg&name=small",
  ],
});
const repost = article({
  anchors: ["https://x.com/Other/status/200"],
  images: ["https://pbs.twimg.com/media/C?format=jpg&name=small"],
});
const videoOnly = article({
  anchors: ["https://x.com/JordHammond/status/300"],
  images: ["https://pbs.twimg.com/ext_tw_video_thumb/D/pu/img/thumb.jpg"],
});
const items = extractXMedia(root([original, repost, videoOnly, original]), "JordHammond");
assert.equal(items.length, 2);
assert.deepEqual(items.map((item) => item.key), ["100:0", "100:1"]);
assert.ok(items.every((item) => item.imageUrl.includes("name=orig")));
assert.ok(items.every((item) => item.postUrl === "https://x.com/JordHammond/status/100"));

const globalImages = [
  linkedImage("https://pbs.twimg.com/media/A?format=jpg&name=small", "https://x.com/JordHammond/status/400/photo/1"),
  linkedImage("https://pbs.twimg.com/media/B?format=jpg&name=small", "https://x.com/JordHammond/status/400/photo/2"),
  linkedImage("https://pbs.twimg.com/media/C?format=jpg&name=small", "https://x.com/Other/status/500/photo/1"),
];
const globalRoot = {
  querySelectorAll(selector) {
    if (selector.includes('img[src*="pbs.twimg.com/media/"]')) return globalImages;
    if (selector.includes('a[href*="/status/"]')) return globalImages.map((image) => image.closest());
    if (selector.includes("main")) return [{}];
    return [];
  },
};
const globalItems = extractXMedia(globalRoot, "JordHammond");
assert.deepEqual(globalItems.map((item) => item.key), ["400:0", "400:1"]);
assert.deepEqual(inspectXPage(globalRoot, "JordHammond"), {
  articles: 0,
  mediaImages: 3,
  statusLinks: 3,
  ownedStatusLinks: 2,
  timelineMarkers: 1,
});

assert.match(detectXPageProblem({ body: { innerText: "Log in to X" } }), /登录 X/);
assert.match(detectXPageProblem({ body: { innerText: "These posts are protected" } }), /私密账号/);
assert.match(detectXPageProblem({ body: { innerText: "Rate limit exceeded" } }), /暂时受限/);
assert.equal(detectXPageProblem({ body: { innerText: "普通页面" } }), "");

console.log("x-adapter tests passed");
