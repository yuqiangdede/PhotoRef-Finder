# PhotoRef Finder 经典摄影参考检索库

本项目通过 **Spring Boot 业务后端 + 本地 Python 推理服务（Chinese-CLIP + FAISS）+ Next.js 前端** 三层架构，根据一段（通常为中文的）场景描述或一张查询图片，返回经典摄影参考作品及可借鉴的拍摄要点。检索全程不需要任何外部 AI API Key，模型与索引均缓存在本地。

## 模块说明

```text
backend/                Java 21 + Spring Boot 3.4 多模块业务后端（端口 8080）
  data/
    photo-ref.db        SQLite 数据库（作品元数据、标签、嵌入向量、状态）
    trash/              软删除保留期文件
    debug-tags/         冗余标签 JSON 快照
    index/              三个 FAISS 索引（image / caption / tag_text）
  photo-app/            可执行 Spring Boot 应用：控制器、配置、定时任务、启动恢复
  photo-storage/        图片暂存、发布、回收站管理
  photo-metadata/       领域对象、枚举、SQLite 仓储
  photo-tagging/        规则中文标签分析与受控词表
  photo-vector-index/   调用推理服务的 HTTP 客户端
  photo-rerank/         向量相似度 + 标签 Jaccard 重排
  photo-search/         文本/图片检索编排
  photo-display/        响应 DTO 映射、借鉴点生成

inference-service/      Python FastAPI 推理服务（端口 8001，仅内部调用）
  .venv/                项目专用 Python 虚拟环境
  .cache/models/        Chinese-CLIP 模型缓存
  app/                  FastAPI 应用：CLIP 编码、FAISS 索引、零样本标签分类

frontend/               Next.js 16 + React 19 + Tailwind 单页前端（端口 3000）
  lib/api.ts            统一 API 客户端
  app/page.tsx          文本/图片双模检索页

browser-extension/      Chrome/Edge Manifest V3 扩展：悬浮网页图片一键收藏到本机图库

pics/                   正式经典参考图片库（新增作品写入这里）
```

## 整体架构与流程

三个服务各自独立运行，仅通过 HTTP 通信：

```text
前端 (3000)  ──HTTP──▶  Java 后端 (8080)  ──HTTP──▶  推理服务 (8001)
  Next.js                 Spring Boot                FastAPI + Chinese-CLIP + FAISS
                            │
                            ├── SQLite (backend/data/photo-ref.db)
                            └── 图片文件 (pics/)
```

### 文本检索流程 `POST /api/v1/search/text`

1. `TaggingService.analyzeText` 对原文做**规则**关键词匹配（受控词表 18 类、175 个中文标签 + 同义词扩展，不调模型）。
2. `VectorIndexClient.encodeText` 把**原文**发给推理服务 `/internal/v1/embed/text`，得到 512 维 Chinese-CLIP 文本向量。
3. `VectorIndexClient.search` 用该向量在推理服务的**三个** FAISS 索引（`image` / `caption` / `tag_text`）上各取 topK=200，按 `photo_id` 合并每类得分。
4. `RerankService.rank` 综合排序：文本检索权重 `0.55*向量 + 0.30*标签Jaccard + 0.15*摄影语言`。
5. `DisplayMapper` 生成中文 `reason`（匹配标签）与 `borrowPoints`（可借鉴点）。

### 图片检索流程 `POST /api/v1/search/image`

1. `PhotoStorageService.stage` 暂存上传图，校验类型/大小并计算 SHA-256。
2. `VectorIndexClient.analyzeImage` 调推理服务 `/internal/v1/analyze/image`，一次性返回 512 维向量**和**零样本标签（对 175 条 `"一张{label}的经典摄影作品"` 提示做 CLIP 零样本分类，覆盖 18 个类别）。
3. 仅在 `image` 索引上取 topK=200。
4. 重排权重：图片检索 `0.60*向量 + 0.25*标签 + 0.15*摄影语言`。

### 标签词表与自定义标签

- `config/taxonomy.yml` 是三端共享的**核心词表**：前端用它决定分类名和默认候选标签，后端用它校验合法分类，推理服务用它生成 zero-shot prompt。
- 用户在“添加作品”页输入的自定义标签是**照片级数据**：保存时进入 SQLite 的 `photo_tags` / `tags_json` 和调试 JSON，后续列表、检索结果、`tag_text` 向量都会包含这些标签。
- 自定义标签**不会自动写回** `config/taxonomy.yml`。这样可以避免临时标签污染全局词表，导致 zero-shot prompt 无限制膨胀、后续图片分析变慢且噪声增加。
- `POST /api/v1/photos/analyze` 的响应标签已统一为扁平结构 `{"scene":["街道"],"mood":["压迫"]}`，与检索和列表接口保持一致，前端无需维护第二套标签解析逻辑。

### 新增作品流程 `POST /api/v1/photos`

1. 暂存图片 → 计算 SHA-256 去重（命中则 409）。
2. 调推理服务分析图片得到 `image` 向量与核心词表标签；前端可在保存前增删标签或补充照片级自定义标签。
3. 同时用标题/描述生成 `caption` 向量，并用**最终合并后的标签**生成 `tag_text` 向量。
4. 落库 SQLite（`photos` 表状态置 `PENDING`，写 `photo_tags` / `photo_embeddings`）。
5. 调 `/internal/v1/index/upsert` 把三个向量写入 FAISS（`vector_id` = UUID 高 63 位）。
6. 发布图片到 `pics/<yyyy>/<MM>/<dd>/<uuid>.<ext>`，状态置 `ACTIVE`。
7. 任何一步失败都可在重启时由 `recoverIncompleteOperations` 恢复。

### 删除作品流程 `DELETE /api/v1/photos/{id}`

状态机：`ACTIVE → DELETING → DELETED → (定期清理)`

1. 标记 `DELETING` → 调 `/internal/v1/index/remove` 移除 FAISS 向量 → 图片与调试 JSON 移入 `data/trash/` → 状态置 `DELETED`。
2. 每日 03:15（`photo.cleanup-cron`）的定时任务清理超过 `photo.delete-retention-days`（默认 30 天）的 `DELETED` 记录，物理删除文件与数据库行。
3. 保留期内相同 SHA-256 不能重新入库。

## 对外接口

所有对外接口都在 Java 后端（`http://127.0.0.1:8080`），CORS 仅允许 `http://localhost:3000` 与 `http://127.0.0.1:3000`。推理服务（8001）为纯内部服务，不对外暴露。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/v1/health` | 健康检查：数据库状态 + 推理服务可达性 + 索引条目数 |
| `POST` | `/api/v1/photos/analyze` | 仅分析上传图片，返回扁平标签和一次性 `analysisToken` |
| `POST` | `/api/v1/photos` | 新增作品（`multipart/form-data`：`image` 文件 + `metadata` JSON） |
| `DELETE` | `/api/v1/photos/{photoId}` | 软删除作品 |
| `POST` | `/api/v1/search/text` | 文本检索，body `{ "text": string, "limit": number }` |
| `POST` | `/api/v1/search/image` | 图片检索，`multipart/form-data`：`image` 文件，query `?limit=` |
| `GET` | `/media/**` | 静态图片资源（由 `pics/` 提供） |

### 示例

```powershell
# 健康检查
Invoke-RestMethod http://127.0.0.1:8080/api/v1/health

# 文本检索
Invoke-RestMethod http://127.0.0.1:8080/api/v1/search/text `
  -Method Post -ContentType "application/json" `
  -Body '{"text":"昏暗的地下车场，一个人站在远处，冷酷、压迫、低饱和","limit":5}'

# 图片检索
curl.exe -X POST "http://127.0.0.1:8080/api/v1/search/image?limit=5" -F "image=@E:\query.jpg"

# 新增作品
$metadata = '{"title":"地下车库","photographer":"示例作者","yearText":"1980","sourceUrl":"https://example.com","copyrightStatus":"public-domain","description":"低照度地下车库中的单人远景","manualTags":{"mood":["压迫","孤独"]}}'
curl.exe -X POST http://127.0.0.1:8080/api/v1/photos `
  -F "image=@E:\photo.jpg" `
  -F "metadata=$metadata;type=application/json"

# 仅分析图片，生成保存时复用的 analysisToken
curl.exe -X POST http://127.0.0.1:8080/api/v1/photos/analyze `
  -F "image=@E:\photo.jpg"

# 删除作品
Invoke-RestMethod http://127.0.0.1:8080/api/v1/photos/{photoId} -Method Delete
```

## 启动方式

需要按顺序启动三个服务：推理服务 → Java 后端 → 前端。

### 1. 推理服务（端口 8001）

```powershell
cd "E:\code\python\PhotoRef Finder\inference-service"
.\setup.ps1    # 首次：创建 .venv，并安装 CPU 依赖 + CUDA 版 PyTorch
.\run.ps1      # 启动 uvicorn，首次文本/图片推理会下载 Chinese-CLIP 模型
```

默认配置：

- 虚拟环境：`inference-service/.venv`
- PyTorch：CUDA 版，安装在 `inference-service/.venv` 中
- 启动默认：`CLIP_DEVICE=cuda`，如果没有可用 GPU 或手动覆盖，代码会回退到 CPU
- 模型：`OFA-Sys/chinese-clip-vit-base-patch16`
- 模型缓存：`inference-service/.cache/models`
- FAISS 索引：`backend/data/index`
- 监听：`http://127.0.0.1:8001`

### 2. Java 后端（端口 8080）

系统无需预装 Maven，`mvnw.ps1` 会在 `backend/.mvn` 下下载便携 Maven：

```powershell
cd "E:\code\python\PhotoRef Finder\backend"
.\mvnw.ps1 test                                   # 运行测试
.\mvnw.ps1 -pl photo-app -am spring-boot:run      # 启动后端
```

主要环境变量（均有默认值）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PHOTO_DATA_DIR` | `./data` | 数据库 / 暂存 / 回收站 / 索引目录 |
| `PHOTO_IMAGE_DIR` | `../pics` | 正式图片库目录 |
| `PHOTO_IMAGE_DATE_ZONE` | 系统默认时区 | 新增图片日期目录使用的时区，例如 `Asia/Shanghai` |
| `PHOTO_INFERENCE_URL` | `http://127.0.0.1:8001` | 推理服务地址 |
| `PHOTO_DELETE_RETENTION_DAYS` | `30` | 软删除保留天数 |
| `PHOTO_CLEANUP_CRON` | `0 15 3 * * *` | 定时清理 cron（默认每天 03:15） |
| `SERVER_PORT` | `8080` | 后端端口 |

### 3. 前端（端口 3000）

```powershell
cd "E:\code\python\PhotoRef Finder\frontend"
npm install
npm run dev      # http://localhost:3000
npm run build    # 生产构建
npm run lint     # eslint
```

前端默认连接 `http://127.0.0.1:8080`，可通过 `NEXT_PUBLIC_API_BASE_URL` 覆盖（需重新构建）。

### 4. 浏览器扩展（Chrome / Edge）

扩展无需安装依赖或构建。先按顺序启动推理服务与 Java 后端，然后在 Chrome/Edge 扩展管理页打开“开发者模式”，选择“加载已解压的扩展程序”，目录选择：

```text
E:\code\python\PhotoRef Finder\browser-extension
```

扩展会在网页普通 `<img>` 上显示“收藏到经典摄影”按钮，并通过后台 Service Worker 调用本机 `http://127.0.0.1:8080` 的 `/api/v1/photos/analyze` 与 `/api/v1/photos`。仅支持 JPEG、PNG、WebP；GIF、SVG、AVIF、`data:`、`blob:`、CSS 背景图和 Canvas 首版不支持。更多说明见 `browser-extension/README.md`。

收藏后的自动打标流程是两段式的：先分析图片拿到自动标签和 `analysisToken`，再在保存时复用这次分析结果，并和当前照片的 `manualTags` 合并后入库。细节见 `browser-extension/README.md` 的“收藏后自动生成标签流程”。

## 数据迁移

迁移时停止全部服务，整体复制以下三处即可：

- `backend/data`（SQLite + FAISS 索引 + 回收站）
- `pics`（正式图片库）
- `inference-service/.cache/models`（Chinese-CLIP 模型）

SQLite 仅保存相对于 `pics` 的图片路径，不依赖原机器的绝对路径。
