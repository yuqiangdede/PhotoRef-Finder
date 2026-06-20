const assert = require("node:assert/strict");
const { buildMetadata, fileNameFromUrl, normalizeContentType, sniffBlobType } = require("../background.js");

async function run() {
  assert.deepEqual(buildMetadata("https://example.com/page", "token-1"), {
    title: "浏览器收藏作品",
    photographer: "未知",
    description: "通过浏览器插件收藏的经典摄影作品",
    sourceUrl: "https://example.com/page",
    copyrightStatus: "待确认",
    manualTags: {},
    analysisToken: "token-1",
  });

  assert.equal(normalizeContentType("image/jpeg; charset=utf-8"), "image/jpeg");
  assert.equal(normalizeContentType(null), "");

  assert.equal(fileNameFromUrl("https://cdn.example.com/a/b/photo.webp?size=large", "image/webp"), "photo.webp");
  assert.match(fileNameFromUrl("https://cdn.example.com/image", "image/png"), /^photoref-\d+\.png$/);

  assert.equal(await sniffBlobType(new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0x00])])), "image/jpeg");
  assert.equal(await sniffBlobType(new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])])), "image/png");
  assert.equal(await sniffBlobType(new Blob([Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])])), "image/webp");
  assert.equal(await sniffBlobType(new Blob([Uint8Array.from([0x47, 0x49, 0x46, 0x38])])), "image/gif");

  console.log("background helper tests passed");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
