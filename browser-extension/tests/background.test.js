const assert = require("node:assert/strict");
const {
  base64ToArrayBuffer,
  buildFileFromBinaryPayload,
  buildFileFromDataUrl,
  buildMetadata,
  detectSourceKind,
  fileNameFromUrl,
  normalizeContentType,
  normalizeXLimit,
  sniffBlobType,
} = require("../background.js");

async function run() {
  assert.deepEqual(buildMetadata("https://example.com/page", "token-1"), {
    title: "浏览器收藏作品",
    photographer: "未知",
    description: "通过浏览器插件收藏的经典摄影作品",
    sourceUrl: "https://example.com/page",
    copyrightStatus: "待确认",
    manualTags: { categorized: {}, customs: [] },
    analysisToken: "token-1",
  });
  assert.deepEqual(buildMetadata("https://x.com/demo/status/1", "token-2", {
    title: "X 摄影作品",
    photographer: "@demo",
    description: "来自 @demo 的 X 摄影作品",
    sourceUrl: "https://x.com/demo/status/1",
  }), {
    title: "X 摄影作品",
    photographer: "@demo",
    description: "来自 @demo 的 X 摄影作品",
    sourceUrl: "https://x.com/demo/status/1",
    copyrightStatus: "待确认",
    manualTags: { categorized: {}, customs: [] },
    analysisToken: "token-2",
  });
  assert.equal(normalizeXLimit(undefined), 500);
  assert.equal(normalizeXLimit(1), 1);
  assert.equal(normalizeXLimit("5000"), 5000);
  assert.throws(() => normalizeXLimit(0), /1–5000/);

  assert.equal(normalizeContentType("image/jpeg; charset=utf-8"), "image/jpeg");
  assert.equal(normalizeContentType(null), "");

  assert.equal(fileNameFromUrl("https://cdn.example.com/a/b/photo.webp?size=large", "image/webp"), "photo.webp");
  assert.match(fileNameFromUrl("https://cdn.example.com/image", "image/png"), /^photoref-\d+\.png$/);
  assert.equal(detectSourceKind("https://cdn.example.com/image.jpg"), "http");
  assert.equal(detectSourceKind("blob:https://example.com/123"), "blob");
  assert.equal(detectSourceKind("data:image/png;base64,AAAA"), "data");

  const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0x00]).buffer;
  const binaryFile = await buildFileFromBinaryPayload(jpegBytes, "blob:https://example.com/123", "");
  assert.equal(binaryFile.type, "image/jpeg");
  assert.match(binaryFile.name, /^photoref-\d+\.jpg$/);

  const base64File = await buildFileFromBinaryPayload("/9j/AA==", "https://cdn.example.com/photo.jpg", "");
  assert.equal(base64File.type, "image/jpeg");
  assert.equal(new Uint8Array(await base64ToArrayBuffer("/9j/AA=="))[0], 0xff);

  const dataFile = await buildFileFromDataUrl("data:image/png;base64,iVBORw0KGgo=");
  assert.equal(dataFile.type, "image/png");
  assert.match(dataFile.name, /^photoref-\d+\.png$/);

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
