# PhotoRef Finder 经典摄影参考检索库

PhotoRef Finder 是一个本地运行的摄影参考检索系统。它通过 **Java Spring Boot 业务后端 + Python FastAPI 推理服务（Chinese-CLIP + FAISS）+ Next.js 前端** 三层架构，根据一段中文场景描述或一张查询图片，返回经典摄影参考作品，并生成中文 `reason` 与 `borrowPoints`（借鉴点）。

系统运行时不需要外部 AI API Key：Chinese-CLIP 模型、SQLite 数据库、FAISS 索引和图片文件都保存在本机。

## 系统要求

当前仓库的启动脚本以 Windows PowerShell 为主，下面命令也以 PowerShell 为准。

- Windows + PowerShell 5.1/7。
- Java 21：运行 Spring Boot 后端。
- Python：创建 `inference-service/.venv` 并运行 FastAPI 推理服务。
- Node.js + npm：运行 Next.js 前端。
- 推荐 NVIDIA CUDA：`inference-service/run.ps1` 默认设置 `CLIP_DEVICE=cuda`；如果 CUDA 不可用，模型代码会回退到 CPU，但速度会明显变慢。
- 首次推理需要下载 `OFA-Sys/chinese-clip-vit-base-patch16`，需确保网络和本地磁盘空间可用。

## 快速开始

首次运行先安装推理服务和前端依赖：

```powershell
cd "E:\code\python\PhotoRef Finder\inference-service"
.\setup.ps1

cd "E:\code\python\PhotoRef Finder\frontend"
npm install
```

之后可以在仓库根目录一键启动三个服务：

```powershell
cd "E:\code\python\PhotoRef Finder"
.\start-all.ps1
```

`start-all.ps1` 会按顺序打开三个 PowerShell 窗口：

1. inference-service：`http://127.0.0.1:8001`
2. backend：`http://127.0.0.1:8080`
3. frontend：`http://localhost:3000`

启动后访问：

- 前端页面：<http://localhost:3000>
- 后端健康检查：<http://127.0.0.1:8080/api/v1/health>

推理服务启动时会预加载 Chinese-CLIP 模型和标签 prompt 向量，因此窗口显示 startup complete 之前会等待一段时间；完成后第一次收藏/检索不再额外触发模型加载。

如果健康检查返回 `degraded`，通常表示推理服务未启动或索引状态暂时不一致；检索、新增、标签更新等依赖推理的操作可能返回 503。

## 模块说明

```text
backend/                Java 21 + Spring Boot 3.4 多模块业务后端（端口 8080）
  data/
    photo-ref.db        SQLite 数据库（作品元数据、标签、嵌入向量、状态）
    trash/              软删除保留期文件
    debug-tags/         冗余标签 JSON 快照
    index/              三个 FAISS 索引（image / caption / tag_text）
  photo-app/            可执行 Spring Boot 应用：控制器、配置、定时任务、启动恢复
  photo-storage/        图片暂存、发布、回收站管理、SHA-256 去重
  photo-metadata/       领域对象、枚举、SQLite 仓储
  photo-tagging/        规则中文标签分析与受控词表
  photo-vector-index/   调用推理服务的 HTTP 客户端
  photo-rerank/         向量相似度 + 标签 Jaccard 重排
  photo-search/         文本/图片检索编排
  photo-display/        响应 DTO 映射、中文理由与借鉴点生成

inference-service/      Python FastAPI 推理服务（端口 8001，仅内部调用）
  .venv/                项目专用 Python 虚拟环境
  .cache/models/        Chinese-CLIP 模型缓存
  app/                  FastAPI 应用：CLIP 编码、FAISS 索引、零样本标签分类

frontend/               Next.js 16 + React 19 + Tailwind 前端（端口 3000）
  lib/api.ts            统一 API 客户端
  app/page.tsx          文本/图片双模检索页
  app/manage/page.tsx   作品管理、添加、标签确认、删除页

browser-extension/      Chrome/Edge Manifest V3 扩展：悬浮收藏网页图片、批量采集 X 账号原创图片

config/taxonomy.yml     三端共享的受控标签词表
pics/                   正式经典参考图片库（新增作品写入这里）
start-all.ps1           一键启动三个本地服务
```

## 整体架构

三个服务各自独立运行，仅通过 HTTP 通信：

```text
前端 (3000)  ──HTTP──▶  Java 后端 (8080)  ──HTTP──▶  推理服务 (8001)
  Next.js                 Spring Boot                FastAPI + Chinese-CLIP + FAISS
                            │
                            ├── SQLite (backend/data/photo-ref.db)
                            └── 图片文件 (pics/ 或 PHOTO_IMAGE_DIR)
```

关键原则：

- **Java 后端是业务事实来源**：拥有 SQLite、图片文件、删除状态、定时清理、启动恢复和所有对外 API。
- **Python 推理服务是无业务状态的计算节点**：负责 Chinese-CLIP 编码、zero-shot 标签推断和 FAISS 索引读写。
- **前端只调用 Java 后端**：不会直接访问推理服务。
- **FAISS 文件位于后端数据目录**：默认在 `backend/data/index/`，由推理服务按 Java 后端指令更新。

## 核心流程

### 文本检索 `POST /api/v1/search/text`

1. `TaggingService.analyzeText` 对原文做规则关键词匹配：受控词表包含 23 类中文标签，并支持同义词扩展；这一步不调用模型。
2. `VectorIndexClient.encodeText` 把原始查询文本发送到推理服务 `/internal/v1/embed/text`，得到 L2 归一化的 Chinese-CLIP 文本向量。
3. `VectorIndexClient.search` 使用该向量在 `image`、`caption`、`tag_text` 三个 FAISS 索引上各取 topK=200，并按 `photo_id` 合并得分。
4. `RerankService.rank` 综合排序：文本检索权重为 `0.55*向量 + 0.30*标签Jaccard + 0.15*摄影语言`。
5. `DisplayMapper` 生成中文 `reason` 和 `borrowPoints`。

### 图片检索 `POST /api/v1/search/image`

1. 后端暂存上传图片，校验类型/大小并计算 SHA-256。
2. 调用推理服务 `/internal/v1/analyze/image`，一次性返回图片向量和 zero-shot 标签。
3. 仅查询 `image` FAISS 索引，topK=200。
4. 重排权重为 `0.60*向量 + 0.25*标签 + 0.15*摄影语言`。
5. 搜索结束后删除临时暂存文件。

### 添加作品：先分析，再保存

添加作品不是一次性直接入库，而是两段式流程：

1. `POST /api/v1/photos/analyze` 上传图片，返回：
   - `tags`：推理服务给出的扁平标签结构；
   - `modelId`：模型 ID；
   - `token`：一次性 `analysisToken`。
2. 用户或前端可确认、删改、补充照片级标签。
3. `POST /api/v1/photos` 上传同一张图片和 `metadata` JSON，`metadata.analysisToken` 必须携带上一步返回的 token。
4. 后端合并自动标签与手工标签，生成三类向量：
   - `image`：图片向量；
   - `caption`：标题/描述文本向量；
   - `tag_text`：最终标签文本向量。
5. 发布图片到 `pics/<yyyy>/<MM>/<dd>/<uuid>.<ext>` 或 `PHOTO_IMAGE_DIR` 指向的目录。
6. 写入 SQLite，并把三类向量 upsert 到 FAISS。
7. 状态最终变为 `ACTIVE`。

`analysisToken` 是单次有效并有过期时间；缺失、过期或已经被消费时，新增接口会返回 400，需要重新调用 `/api/v1/photos/analyze`。

### 标签词表与自定义标签

- `config/taxonomy.yml` 是三端共享的核心词表：后端用它校验分类和文本标签分析，推理服务用它生成 zero-shot prompt，前端通过 `GET /api/v1/taxonomy` 获取分类与候选标签。
- 用户在添加或管理页面输入的自定义标签是照片级数据，会进入 SQLite、搜索结果和 `tag_text` 向量。
- 自定义标签不会自动写回 `config/taxonomy.yml`；只有在管理页点“升为共享”或调用 `POST /api/v1/taxonomy/promotions` 时，才会把标签加入现有分类下的共享 taxonomy。
- 共享 taxonomy 升级成功后，backend 会立即 reload，前端刷新后可见；backend 还会主动通知 inference-service reload，因此后续自动分析通常会立即吃到新词。若推理服务 reload 失败，接口会保留 YAML 变更并返回告警。

### 编辑标签 `PUT /api/v1/photos/{photoId}/tags`

标签编辑会：

1. 更新 SQLite 中该照片的标签。
2. 将标签确认状态置为 `CONFIRMED`。
3. 重新生成 `TAG_TEXT` 向量。
4. 把该照片的向量重新 upsert 到 FAISS。

### 升级共享 taxonomy `POST /api/v1/taxonomy/promotions`

请求体：

```json
{
  "categoryKey": "mood",
  "label": "压迫感",
  "sourcePhotoId": "optional-photo-id"
}
```

行为：

1. 只允许把标签加入已有分类。
2. 同分类下完全同名的标签不会重复写入，会返回 `already_exists`。
3. 成功写入后，backend 立即 reload 本地 taxonomy。
4. backend 会同步调用 inference-service 的 taxonomy reload 接口；若该步骤失败，响应中的 `reloadedInference` 会是 `false`。

### 删除作品 `DELETE /api/v1/photos/{photoId}`

删除是软删除状态机：

```text
ACTIVE → DELETING → DELETED → 定期物理清理
```

1. 后端先标记 `DELETING`。
2. 调用推理服务 `/internal/v1/index/remove` 从 FAISS 移除向量。
3. 图片和调试 JSON 移入 `backend/data/trash/`。
4. 数据库状态置为 `DELETED` 并写入 `deleted_at`。
5. 定时任务按 `PHOTO_CLEANUP_CRON` 清理超过 `PHOTO_DELETE_RETENTION_DAYS` 的记录。

默认清理时间是每天 03:15，默认保留 30 天。保留期内，相同 SHA-256 的图片不能重新入库。

### 启动恢复

后端启动完成后会运行恢复逻辑：

- `PENDING` / `ACTIVE`：补写或重写 FAISS 索引。
- `DELETING`：继续完成删除流程。

因此添加和删除流程即使在中途崩溃，也可以在下次启动时尽量恢复到一致状态。

## 对外 API

所有对外 API 都在 Java 后端：`http://127.0.0.1:8080`。

CORS 允许：

- `http://localhost:3000`
- `http://127.0.0.1:3000`
- `chrome-extension://*`
- `edge-extension://*`

推理服务 `http://127.0.0.1:8001` 仅供后端内部调用，不提供 Swagger/ReDoc，也不应由前端直接访问。

| 方法 | 路径 | 说明 | 备注 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/health` | 健康检查：数据库、活跃照片数、索引计数、推理服务状态 | 推理不可达时可能为 `degraded` |
| `GET` | `/api/v1/photos` | 获取全部 `ACTIVE` 作品列表 | 管理页使用 |
| `POST` | `/api/v1/photos/analyze` | 分析上传图片，返回标签与一次性 `analysisToken` | `multipart/form-data`，字段 `image` |
| `POST` | `/api/v1/photos` | 新增作品 | `multipart/form-data`：`image` + `metadata` JSON；需带 `analysisToken` |
| `PUT` | `/api/v1/photos/{photoId}/tags` | 更新作品标签并确认 | body 为 `{ "tags": { ... } }` |
| `DELETE` | `/api/v1/photos/{photoId}` | 软删除作品 | 成功返回 204 |
| `POST` | `/api/v1/search/text` | 文本检索 | body `{ "text": string, "limit": number }`，`limit` 1-20，默认 5 |
| `POST` | `/api/v1/search/image` | 图片检索 | `multipart/form-data` 字段 `image`，query `?limit=5` |
| `GET` | `/api/v1/taxonomy` | 获取受控词表分类与标签 | 前端标签面板使用 |
| `GET` | `/media/**` | 静态图片资源 | 映射到 `PHOTO_IMAGE_DIR` |

### API 示例

```powershell
# 健康检查
Invoke-RestMethod http://127.0.0.1:8080/api/v1/health

# 文本检索
Invoke-RestMethod http://127.0.0.1:8080/api/v1/search/text `
  -Method Post -ContentType "application/json" `
  -Body '{"text":"昏暗的地下车场，一个人站在远处，冷酷、压迫、低饱和","limit":5}'

# 图片检索
curl.exe -X POST "http://127.0.0.1:8080/api/v1/search/image?limit=5" `
  -F "image=@E:\query.jpg"

# 获取作品列表
Invoke-RestMethod http://127.0.0.1:8080/api/v1/photos

# 获取受控词表
Invoke-RestMethod http://127.0.0.1:8080/api/v1/taxonomy
```

添加作品需要先分析图片，再携带 `analysisToken` 保存：

```powershell
# 1) 先分析图片，拿 analysisToken
$analysis = curl.exe -s -X POST http://127.0.0.1:8080/api/v1/photos/analyze `
  -F "image=@E:\photo.jpg" | ConvertFrom-Json

# 2) 保存作品时带上 analysisToken
$metadata = @{
  title = "地下车库"
  photographer = "示例作者"
  yearText = "1980"
  sourceUrl = "https://example.com"
  copyrightStatus = "public-domain"
  description = "低照度地下车库中的单人远景"
  manualTags = @{ mood = @("压迫", "孤独") }
  analysisToken = $analysis.token
} | ConvertTo-Json -Depth 5 -Compress

curl.exe -X POST http://127.0.0.1:8080/api/v1/photos `
  -F "image=@E:\photo.jpg" `
  -F "metadata=$metadata;type=application/json"
```

```powershell
# 更新标签
$tags = '{"tags":{"mood":["压迫","孤独"],"lighting":["低照度"]}}'
Invoke-RestMethod http://127.0.0.1:8080/api/v1/photos/{photoId}/tags `
  -Method Put -ContentType "application/json" -Body $tags

# 删除作品
Invoke-RestMethod http://127.0.0.1:8080/api/v1/photos/{photoId} -Method Delete
```

## 启动方式

推荐首次安装依赖后使用根目录的 `start-all.ps1`。如果需要单独启动服务，按以下顺序执行。

### 1. 推理服务（端口 8001）

```powershell
cd "E:\code\python\PhotoRef Finder\inference-service"
.\setup.ps1    # 首次：创建 .venv，安装 requirements.txt 和 requirements-cuda.txt
.\run.ps1      # 启动 uvicorn，首次文本/图片推理会下载 Chinese-CLIP 模型
```

默认行为：

- 虚拟环境：`inference-service/.venv`
- 模型：`OFA-Sys/chinese-clip-vit-base-patch16`
- 模型缓存：`inference-service/.cache/models`
- FAISS 索引目录：`backend/data/index`
- `run.ps1` 默认设置 `CLIP_DEVICE=cuda`
- 监听：`http://127.0.0.1:8001`

如果要强制 CPU：

```powershell
$env:CLIP_DEVICE = "cpu"
.\run.ps1
```

### 2. Java 后端（端口 8080）

无需预装 Maven，`mvnw.ps1` 会下载并使用项目内 Maven：

```powershell
cd "E:\code\python\PhotoRef Finder\backend"
.\mvnw.ps1 test
.\mvnw.ps1 -pl photo-app -am spring-boot:run
```

### 3. 前端（端口 3000）

```powershell
cd "E:\code\python\PhotoRef Finder\frontend"
npm install
npm run dev      # http://localhost:3000
npm run build    # 生产构建
npm run start    # 运行生产构建
npm run lint     # ESLint
```

前端默认连接 `http://127.0.0.1:8080`。如需修改后端地址，设置 `NEXT_PUBLIC_API_BASE_URL` 后重新构建前端。

## 配置项

### Java 后端

配置来源：`backend/photo-app/src/main/resources/application.yml`。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SERVER_PORT` | `8080` | 后端监听端口 |
| `PHOTO_LOG_FILE` | `logs/photoref-backend.log` | 后端日志文件，路径相对启动进程工作目录 |
| `PHOTO_DATA_DIR` | `./data` | SQLite、tmp、trash、debug-tags、index 等数据目录 |
| `PHOTO_IMAGE_DIR` | `E:/code/python/PhotoRef Finder/pics` | 正式图片库目录。当前默认值是开发机绝对路径，换机器建议显式覆盖 |
| `PHOTO_IMAGE_DATE_ZONE` | 空值 | 新增图片日期目录使用的时区；空值使用系统默认时区 |
| `PHOTO_INFERENCE_URL` | `http://127.0.0.1:8001` | 推理服务地址 |
| `PHOTO_TAXONOMY_PATH` | `config/taxonomy.yml` | 受控词表路径 |
| `PHOTO_DELETE_RETENTION_DAYS` | `30` | 软删除保留天数 |
| `PHOTO_CLEANUP_CRON` | `0 15 3 * * *` | 物理清理定时任务，默认每天 03:15 |
| `PHOTO_ANALYSIS_TOKEN_TTL_MINUTES` | `120` | 图片分析 token 有效期，单位分钟 |
| `PHOTO_ANALYSIS_CACHE_CLEANUP_MS` | `600000` | 分析缓存清理间隔，单位毫秒 |

Spring multipart 限制：

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `spring.servlet.multipart.max-file-size` | `20MB` | 单文件上传上限 |
| `spring.servlet.multipart.max-request-size` | `22MB` | 单请求上传上限 |

### Python 推理服务

| 环境变量 | 默认值 / 行为 | 说明 |
| --- | --- | --- |
| `PHOTOREF_PYTHON` | 未设置时由 `setup.ps1` 自行选择 | 指定用于创建 `.venv` 的 Python 可执行文件 |
| `CLIP_MODEL_ID` | `OFA-Sys/chinese-clip-vit-base-patch16` | Hugging Face 模型 ID |
| `CLIP_DEVICE` | 代码默认 `auto`；`run.ps1` 默认 `cuda` | 可设为 `auto`、`cpu`、`cuda` |
| `CLIP_MODEL_CACHE` | `inference-service/.cache/models` | 模型缓存目录 |
| `HF_HOME` | 默认同 `CLIP_MODEL_CACHE` | Hugging Face 缓存目录 |
| `FAISS_INDEX_DIR` | `backend/data/index` | FAISS 索引文件目录，需与后端数据目录匹配 |
| `TAXONOMY_PATH` | `config/taxonomy.yml` | 推理服务 zero-shot 标签词表路径 |
| `DISABLE_SAFETENSORS_CONVERSION` | `true` | 禁用 safetensors 转换，使用当前脚本默认行为 |
| `KMP_DUPLICATE_LIB_OK` | `TRUE` | 避免部分 OpenMP 运行时冲突 |

推理服务内部端点位于 `/internal/v1/*`，包括健康检查、文本编码、图片分析、索引 upsert/remove/search。它们只应由 Java 后端调用。

### 前端

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `http://127.0.0.1:8080` | 前端调用 Java 后端的基础 URL，构建时生效 |

`next.config.mjs` 允许加载本地后端 `/media/**` 图片，以及配置中的远程图片域名。新增其它图片来源时需要同步更新 Next.js image 配置。

## 数据与缓存位置

| 路径 | 内容 |
| --- | --- |
| `backend/data/photo-ref.db` | SQLite 数据库 |
| `backend/data/index/` | FAISS 索引文件与 manifest |
| `backend/data/tmp/` | 上传暂存文件 |
| `backend/data/trash/` | 软删除保留期内的图片与调试 JSON |
| `backend/data/debug-tags/` | 标签分析调试快照 |
| `logs/photoref-backend.log` | 后端日志，具体位置取决于启动进程工作目录和 `PHOTO_LOG_FILE` |
| `pics/` 或 `PHOTO_IMAGE_DIR` | 正式发布图片库 |
| `inference-service/.cache/models/` | Chinese-CLIP / Hugging Face 模型缓存 |
| `inference-service/.venv/` | Python 虚拟环境 |

SQLite 保存的是相对于图片库目录的路径，因此迁移时只要同步数据库、图片目录和模型缓存即可。

## 浏览器扩展

`browser-extension/` 是 Chrome/Edge Manifest V3 扩展，无需构建。启动推理服务和后端后，在浏览器扩展管理页启用“开发者模式”，选择“加载已解压的扩展程序”，目录选择：

```text
E:\code\python\PhotoRef Finder\browser-extension
```

扩展会在网页普通 `<img>` 上显示“收藏到经典摄影”按钮，并通过后台 Service Worker 调用本机 Java 后端的：

- `/api/v1/photos/analyze`
- `/api/v1/photos`

扩展不会直接调用推理服务。当前后端 CORS 已允许 `chrome-extension://*` 与 `edge-extension://*`。

扩展会优先把页面里的 `blob:` 图片在浏览器内解析成 `File` 再上传；`data:` 图片直接在扩展后台解析；普通 `http/https` 图片保留后台下载兜底。首版支持 JPEG、PNG、WebP；不支持 GIF、SVG、AVIF、`file:`、CSS 背景图和 Canvas。更多安装、调试、请求 ID 排查说明见 `browser-extension/README.md`。

## 测试与验证

### Java 后端

```powershell
cd "E:\code\python\PhotoRef Finder\backend"
.\mvnw.ps1 test
.\mvnw.ps1 -pl photo-tagging test
.\mvnw.ps1 -pl photo-app -Dtest=ApplicationSmokeTest#healthReportsProjectDatabaseAndDegradedInference test
```

### Python 推理服务

```powershell
cd "E:\code\python\PhotoRef Finder\inference-service"
python -m pytest
python -m pytest tests/test_index_store.py::test_upsert_search_remove
```

### 前端

```powershell
cd "E:\code\python\PhotoRef Finder\frontend"
npm run lint
npm run build
```

### 浏览器扩展辅助测试

```powershell
cd "E:\code\python\PhotoRef Finder"
node browser-extension/tests/background.test.js
```

### 手动健康检查

```powershell
Invoke-RestMethod http://127.0.0.1:8080/api/v1/health
```

## 常见问题 / 故障排查

### 后端健康检查是 `degraded`

通常表示推理服务不可达，或活跃照片数与 FAISS 索引数暂时不一致。先确认 `http://127.0.0.1:8001/internal/v1/health` 可由本机访问，再重启后端触发恢复逻辑。

### 搜索、新增、编辑标签返回 503

这些操作依赖推理服务。按顺序启动：inference-service → backend → frontend。

### 推理服务启动很慢

推理服务启动时会预加载 Chinese-CLIP 模型，并提前编码标签词表 prompt。这样启动窗口显示完成前会等待一段时间，但第一次收藏图片或第一次检索不再额外触发模型加载。模型缓存到 `inference-service/.cache/models/` 后，后续启动会快很多。

### 没有 CUDA 或 CUDA 报错

可以强制 CPU：

```powershell
cd "E:\code\python\PhotoRef Finder\inference-service"
$env:CLIP_DEVICE = "cpu"
.\run.ps1
```

### 新增作品返回 400，提示 analysis token 缺失或过期

先调用 `/api/v1/photos/analyze`，再把返回的 `token` 写入 `metadata.analysisToken`。token 单次有效，默认 120 分钟过期。

### 新增作品返回 409

说明 SHA-256 去重命中。即使作品已软删除，在保留期内同一张图片也不能重新入库。

### 上传失败

后端单文件上限为 20MB，单请求上限为 22MB。图片需为 JPEG、PNG 或 WebP；极小或损坏图片会被拒绝。

### 修改 `config/taxonomy.yml` 后前端没变化

重启 backend 和 inference-service，然后刷新前端页面。前端通过 `/api/v1/taxonomy` 从后端读取词表。

### PowerShell 脚本无法执行

可以在当前 PowerShell 会话中临时放宽执行策略：

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

也可以直接使用项目的 `start-all.ps1`，它启动子窗口时会使用 `-ExecutionPolicy Bypass`。

### 端口被占用

默认端口：

- inference-service：8001
- backend：8080
- frontend：3000

如需更改后端端口，设置 `SERVER_PORT`；如需更改前端连接地址，设置 `NEXT_PUBLIC_API_BASE_URL` 并重新构建。

## 数据迁移

迁移前停止全部服务，然后整体复制以下目录：

- `backend/data`：SQLite、FAISS 索引、回收站、调试快照。
- `pics` 或 `PHOTO_IMAGE_DIR` 指向的图片库目录。
- `inference-service/.cache/models`：Chinese-CLIP 模型缓存。

迁移到新机器后建议显式设置：

```powershell
$env:PHOTO_DATA_DIR = "E:\photoref\data"
$env:PHOTO_IMAGE_DIR = "E:\photoref\pics"
$env:PHOTO_INFERENCE_URL = "http://127.0.0.1:8001"
```

SQLite 中的图片路径是相对于图片库目录保存的，因此只要保持目录内容完整，迁移不依赖原机器的绝对路径。
