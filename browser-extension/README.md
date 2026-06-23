# 经典摄影收藏助手（Chrome / Edge 扩展）

这是 PhotoRef Finder 的无构建 Manifest V3 浏览器扩展。加载后，鼠标悬浮在网页中的普通图片上，会出现“收藏到经典摄影”按钮；点击后扩展会先把页面里的图片解析成可上传的 `File`，再发送到本机后端，由后端完成分析、去重、保存到 `pics/<yyyy>/<MM>/<dd>/`、写入 SQLite，并更新 FAISS 索引。

## 安装方式

1. 先启动本机服务：
   1. 推理服务：`inference-service`，端口 `8001`
   2. Java 后端：`backend`，端口 `8080`
   3. 前端管理页可选：`frontend`，端口 `3000`
2. 打开 Chrome 或 Edge 的扩展管理页：
   - Chrome：`chrome://extensions/`
   - Edge：`edge://extensions/`
3. 打开“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择本目录：`browser-extension/`。

本扩展不需要 `npm install`，也不需要构建。

## 使用方式

1. 打开一个普通网页。
2. 鼠标移到一张足够大的图片上。
3. 当图片显示尺寸不小于 `160×120`，且图片地址是 HTTP/HTTPS、`blob:` 或 `data:` 时，会出现“收藏到经典摄影”按钮。
4. 点击按钮后会显示：
   - `收藏中…`：正在下载图片、分析并保存。
   - `收藏成功`：已经写入本机图库。
   - `已存在`：后端检测到相同图片 SHA-256 已存在或仍在删除保留期内。
   - `重试`：下载、分析或保存失败，可再次点击。

## X 账号批量采集

1. 确保当前 Chrome / Edge 已登录 X，并且可以正常打开目标账号的 Media 页面。
2. 点击浏览器工具栏中的“经典摄影收藏助手”图标。
3. 输入账号主页，例如 `https://x.com/JordHammond`，设置最多采集数量；默认是 500 张，允许范围为 1–5000 张。
4. 点击“开始采集”。扩展会打开该账号的 `/media` 页面，逐步向下滚动，只识别作者属于该账号的原创图片帖。
5. 弹窗会显示发现、入库、重复和失败数量，并提供暂停、继续、取消及失败项重试。

多图帖子按每张图片一件作品计数。任务达到数量上限，或连续滚动后不再发现新帖子时结束。关闭采集页面、离开 Media 页面或关闭浏览器会停止运行；任务进度保存在 `chrome.storage.local`，下次打开扩展后可手动继续。

每张 X 图片使用以下元数据：

```json
{
  "title": "X 摄影作品",
  "photographer": "@账号名",
  "description": "来自 @账号名 的 X 摄影作品",
  "sourceUrl": "对应帖子的永久链接",
  "copyrightStatus": "待确认"
}
```

批量工具不调用 X 私有 API、不导出 Cookie，也不会绕过登录、私密账号或平台访问限制。请仅采集你有权访问和保存的公开内容。

## 固定元数据

首版不解析摄影网站的标题、作者或版权信息，统一提交：

```json
{
  "title": "浏览器收藏作品",
  "photographer": "未知",
  "description": "通过浏览器插件收藏的经典摄影作品",
  "sourceUrl": "当前网页地址",
  "copyrightStatus": "待确认",
  "manualTags": {}
}
```

标签由本机 CLIP 分析结果自动补充。后续可在管理页人工整理标题、作者、版权和标签。

## 收藏后自动生成标签流程

点击“收藏到经典摄影”后，扩展会按下面的顺序处理这张图：

1. 如果图片是页面内生成的 `blob:` 资源，内容脚本会先在页面上下文里把它读成 `Blob`，转成 base64 后再交给后台组装成 `File`。
2. 如果图片是普通 `http/https` 资源，内容脚本会优先带着当前页面的 referrer 和 cookie 把图片读成二进制，转成 base64 后再交给后台上传。
3. 如果页面侧读取失败，后台会再按原来的方式直接下载原图作为回退。
4. 如果图片是 `data:` 资源，后台会直接把它解析成二进制文件。
5. 扩展会统一检查类型和大小，只接受 JPEG、PNG、WebP，且不能超过 20 MB。
6. 扩展先请求 `POST /api/v1/photos/analyze`，把这张图片送到本机后端做一次 CLIP 分析。
7. 后端会把本次分析结果暂存到内存里，同时返回一组自动标签和一个一次性的 `analysisToken`。
8. 扩展再请求 `POST /api/v1/photos` 保存作品，并把同一张图片和 `analysisToken` 一起提交。
9. 后端在保存时会取回刚才缓存的分析结果，和提交的 `manualTags` 合并成这张照片最终的标签。
10. 保存完成后，后端会把图片落到 `pics/<yyyy>/<MM>/<dd>/`，写入 SQLite，并更新 FAISS 索引。

这意味着收藏动作本身就是“先自动打标，再保存入库”的两段式流程，不需要用户手动再点一次分析。

## 权限说明

扩展声明了这些访问范围：

- `http://*/*`、`https://*/*`：后台 Service Worker 需要下载网页中的原图 Blob。
- `http://127.0.0.1:8080/*`：调用本机 PhotoRef Finder 后端。
- `storage`：保存轻量的重试状态；不会持久缓存图片二进制。

图片下载和后端调用都在扩展后台完成，不从网页上下文直接调用本机接口。

## 支持范围

支持：

- 普通 `<img>` 图片。
- `blob:` 和 `data:` 图片地址，只要浏览器能正常显示成一张图片。
- JPEG、PNG、WebP。
- 动态插入或懒加载后已经显示出来的图片。

暂不支持：

- GIF、SVG、AVIF。
- `file:` 图片地址。
- CSS 背景图。
- Canvas。
- 强 CORS 限制且页面侧也无法读取二进制的图片。

## 常见错误

### 显示“重试”，提示无法连接本机后端

请确认 Java 后端已经启动，并监听：

```text
http://127.0.0.1:8080
```

### 查看一次收藏的完整日志

1. 打开 `edge://extensions/` 或 `chrome://extensions/`。
2. 找到“经典摄影收藏助手”，点击“Service Worker”旁的“检查视图”。
3. 再次点击网页上的收藏按钮，在控制台筛选 `PhotoRef`。
4. 复制失败按钮或控制台中的请求 ID，例如 `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`。
5. 在后端日志中搜索同一个 ID：

```powershell
rg -n "请求ID" backend/photo-app/logs/photoref-backend.log
```

扩展会记录图片下载、分析请求、保存请求的 HTTP 状态及错误响应体；Java 后端会记录请求媒体类型、文件大小、最终状态、耗时和异常堆栈。

### 推理服务不可用或 503

请先启动 inference-service，再启动 Java 后端。后端健康接口可能显示 degraded，但新增/分析图片需要推理服务可用。

### 图片下载失败（403 / 404）

扩展现在会先尝试在页面侧读取普通图片，再回退到后台直连下载。若站点同时限制页面读取和后台直连，或者图片地址本身已失效，仍然会提示失败并允许重试。

`archiposition.com` 的图片 CDN 会校验 `Referer`。扩展内置了仅作用于 `image.archiposition.com` 图片下载请求的兼容规则；更新代码后需在扩展管理页重新加载扩展，并刷新已打开的文章页。

### 图片超过 20 MB

后端上传上限是 20 MB。请选择更小的 JPEG、PNG 或 WebP 图片。

### 显示“已存在”

后端按图片 SHA-256 去重。同一图片已经收藏过，或仍在删除保留期内时，会返回 409，扩展显示“已存在”。

### Extension context invalidated

这通常发生在扩展刚被重新加载、更新或代码文件变更后：旧页面里已经注入的 content script 失效，无法再和新的 Service Worker 通信。刷新当前网页后再点击收藏即可。扩展会把这类底层错误提示为“扩展已重新加载，请刷新当前网页后重试”。

### token 过期或任务中断

扩展每次点击都会重新下载并分析图片。若中途失败，点击“重试”会重新执行完整流程。

## 开发备注

- 插件入口：`manifest.json`
- 页面悬浮按钮：`content.js` / `content.css`
- 图片下载和后端 API：`background.js`
- 后端接口：
  - `POST /api/v1/photos/analyze`
  - `POST /api/v1/photos`

可运行轻量后台 helper 测试：

```powershell
node browser-extension/tests/background.test.js
node browser-extension/tests/x-adapter.test.js
node browser-extension/tests/task-state.test.js
```

如果真实浏览器测试中发现扩展后台请求仍被后端 CORS 拒绝，再考虑把固定的 `chrome-extension://<扩展ID>` 加入后端 CORS 白名单；首版默认不修改后端。
