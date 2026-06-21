# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

PhotoRef Finder is a local photography reference search engine. Given a short (usually Chinese) scene description or a query image, it returns classic reference photos with Chinese `reason` strings and `borrowPoints` (借鉴点). The stack is three locally-run services that communicate only over HTTP — no external AI API keys are needed at runtime; the Chinese-CLIP model and FAISS indexes are cached locally.

The UI and user-facing strings (reasons, borrow points, summaries, tag labels) are in Chinese. Internal code, identifiers, and tag category keys are in English.

## Repository Layout

- `backend/` — Java 21 + Spring Boot 3.4 multi-module business backend (port 8080). Source of truth: SQLite + image files.
- `inference-service/` — Python FastAPI service running Chinese-CLIP + FAISS (port 8001). Internal only; never exposed to the frontend.
- `frontend/` — Next.js 16 + React 19 + Tailwind single-page app (port 3000).
- `pics/` — Published reference photos. New photos are written here as `<yyyy>/<MM>/<dd>/<uuid>.<ext>`; historical photos may still use the legacy `<first-2-chars-of-uuid>/<uuid>.<ext>` layout.

## Common Commands

### Inference service (cwd = `inference-service/`)

```powershell
.\setup.ps1    # Creates .venv and installs requirements.txt (first run)
.\run.ps1      # Launches uvicorn on 127.0.0.1:8001; first request downloads the model
python -m pytest                                                  # run tests
python -m pytest tests/test_index_store.py::test_upsert_search_remove   # single test
```

### Java backend (cwd = `backend/`)

No preinstalled Maven needed — `mvnw.ps1` downloads a portable Maven into `backend/.mvn`.

```powershell
.\mvnw.ps1 test                                   # full test suite
.\mvnw.ps1 -pl photo-app -am spring-boot:run      # run backend on :8080
.\mvnw.ps1 -pl photo-tagging test                 # test a single module
.\mvnw.ps1 -pl photo-app -Dtest=ApplicationSmokeTest#healthReportsProjectDatabaseAndDegradedInference test
```

### Frontend (cwd = `frontend/`)

```powershell
npm install
npm run dev      # http://localhost:3000
npm run build
npm run lint     # eslint-config-next
```

### Startup order

Inference service (8001) → Java backend (8080) → frontend (3000). The Java backend's health endpoint reports `degraded` if the inference service is unreachable, but search/add calls will fail with 503 — start the inference service first.

## Architecture

### Three-service separation (critical)

The **Java backend is the source of truth**; the **inference service is a stateless compute node**. The Java side owns SQLite (`photos`, `tags`, `photo_tags`, `photo_embeddings`), the image files in `pics/`, and orchestrates all workflows. The Python side owns the Chinese-CLIP model and three FAISS indexes, but holds no business state — every FAISS mutation is driven by an HTTP call from Java, and the FAISS files live under `backend/data/index/` (not under `inference-service/`).

The inference service exposes only `/internal/v1/*` endpoints (see `inference-service/app/main.py`). It is never called directly by the frontend. `VectorIndexClient` (in `backend/photo-vector-index/`) is the single Java component that talks to it, using a `RestClient` with a 5 s connect timeout and 300 s read timeout (image analysis is slow).

### Java backend module graph

`backend/` is a Maven multi-module project under `com.photoref`. Dependency flow (each module is a thin Spring component layer):

```
photo-app  (controllers, config, scheduling, main class PhotoRefApplication)
  ├── photo-search      (orchestration: searchText / searchImage)
  │     ├── photo-tagging     (rule-based Chinese tag analysis, ControlledTaxonomy)
  │     ├── photo-vector-index (HTTP client to inference service)
  │     └── photo-rerank      (vector + tag Jaccard scoring)
  ├── photo-storage     (image staging/publish/trash, 20 MB cap, SHA-256 dedup)
  ├── photo-metadata    (PhotoRecord, TagSet, PhotoRepository via JdbcTemplate)
  └── photo-display     (SearchResponse DTO, reason/borrowPoints generation)
```

### Request flows

**Text search** (`POST /api/v1/search/text` → `SearchController` → `PhotoSearchService.searchText`):
1. `TaggingService.analyzeText` — rule-based substring matching against 23 Chinese tag categories + synonym expansion (e.g. "昏暗" → "低照度"). No ML.
2. `VectorIndexClient.encodeText` — sends the **original** text to `/internal/v1/embed/text`, gets a 512-D L2-normalized vector.
3. `VectorIndexClient.search` — queries **all three** FAISS indexes (`image`, `caption`, `tag_text`), topK=200 each, merged by `photo_id` with per-kind scores.
4. `RerankService.rank` — weights: **`0.55*vector + 0.30*tags + 0.15*language`** (image query uses `0.60*vector + 0.25*tags + 0.15*language`). Tune relevance here.
5. `DisplayMapper` builds the Chinese `reason` from overlapping tags and `borrowPoints` from matched categories.

**Image search** (`POST /api/v1/search/image`): stages upload → `/internal/v1/analyze/image` returns **both** a vector and a zero-shot `TagSet` in one call → queries only the `image` FAISS index → same rerank (image weights).

**Add photo** (`POST /api/v1/photos`): stage + SHA-256 dedup (409 on collision) → inference service produces `image` vector + tags; `caption` and `tag_text` vectors are encoded from title/description/tags → SQLite insert (status `PENDING`) → `/internal/v1/index/upsert` of all three vectors → publish image to `pics/` → status `ACTIVE`. `vector_id` is `UUID.getMostSignificantBits() & Long.MAX_VALUE` (non-negative signed long for FAISS).

**Delete photo** (`DELETE /api/v1/photos/{id}`): state machine `ACTIVE → DELETING → DELETED → purged`. Soft-delete removes from FAISS, moves image + debug JSON to `backend/data/trash/`, sets `deleted_at`. A `@Scheduled` cron (`photo.cleanup-cron`, default `0 15 3 * * *` = daily 03:15) physically purges rows whose `deleted_at` is older than `photo.delete-retention-days` (default 30). Same SHA-256 cannot re-enter during retention.

### Startup recovery

`PhotoCommandService.recoverIncompleteOperations` runs on `ApplicationReadyEvent` and reconciles any photos left mid-flow by a crash: `PENDING`/`ACTIVE` are re-upserted to FAISS; `DELETING` completes the delete. This is why the add/delete flows can use multi-step writes without distributed transactions.

### SQLite specifics

`DataSourceConfig` uses HikariCP with **max pool size 1** (SQLite only allows one writer). JDBC URL is `jdbc:sqlite:<data-dir>/photo-ref.db?foreign_keys=on`. `schema.sql` runs on every startup (`spring.sql.init.mode=always`) and is idempotent. Vectors are stored as little-endian float32 BLOBs in `photo_embeddings` (one row per `photo_id × kind`).

### Inference service internals (`inference-service/app/`)

- `model.py::ChineseClipEncoder` — loads `OFA-Sys/chinese-clip-vit-base-patch16`. **Text encoding bypasses `model.get_text_features`**: under transformers 4.57, `ChineseCLIPTextModel` has no pooler, so the encoder calls `text_model(**inputs)` and projects `last_hidden_state[:, 0, :]` (the [CLS] token) through `text_projection` manually. Do not "simplify" this back to `get_text_features` without verifying against the installed transformers version. Image encoding uses `get_image_features` normally. All vectors are L2-normalized before leaving the encoder. Unlike the deleted legacy `backend/`, this service does **not** set `local_files_only=True` — the model downloads lazily on first request.
- `index_store.py::FaissIndexStore` — three `IndexIDMap2(IndexFlatIP)` indexes (dimension 512; `IndexFlatIP` = cosine similarity since vectors are L2-normalized). `upsert`/`remove` acquire an `RLock`, mutate all three, then `_publish` writes each `.faiss` + `manifest.json` via `.tmp` + `os.replace` (atomic). `manifest.json` maps `int64 vectorId → photo_id`. Default index dir is `backend/data/index` (overridable via `FAISS_INDEX_DIR`); `run.ps1` sets this explicitly.
- `taxonomy.py::classify` — zero-shot tag inference. Encodes 436 prompts of the form `"一张{label}的经典摄影作品"` once (cached), then dot-products against the image vector. 23 categories, top 3 per category with confidence ≥ 0.20 (falls back to top-1 if none clear). Tags carry `source: "clip-zero-shot"`.
- `main.py` — FastAPI app with `docs_url=None, redoc_url=None` (no Swagger UI; internal only). Six `/internal/v1/*` endpoints.

### Frontend

- Single-page client component in `app/page.tsx` with two tabs (text / image). Talks to the backend only through `lib/api.ts`, which posts to `/api/v1/search/text` (`{text, limit: 5}`) and `/api/v1/search/image` (multipart, `?limit=5`). `lib/api.ts` auto-prefixes relative `imageUrl` values with `NEXT_PUBLIC_API_BASE_URL` (default `http://127.0.0.1:8080`).
- `next.config.mjs` whitelists three remote image hosts: `images.unsplash.com`, `127.0.0.1:8080/media/**`, `localhost:8080/media/**`. Adding thumbnails from any other host requires updating `remotePatterns` or `next/image` will reject them.
- Tailwind theme tokens (`ink` `#181714`, `paper` `#f5f1e8`, `muted` `#756f64`, `line` `#d9d1c2`, `accent` `#9f4b32`) are defined in `tailwind.config.ts`; reuse them rather than hardcoding hex.
- `NEXT_PUBLIC_API_BASE_URL` is resolved at build time — changing it requires a frontend rebuild.

## Configuration

### Java backend (`backend/photo-app/src/main/resources/application.yml`)

| Property | Env var | Default | Notes |
| --- | --- | --- | --- |
| `server.port` | `SERVER_PORT` | `8080` | |
| `photo.data-dir` | `PHOTO_DATA_DIR` | `./data` | DB, tmp, trash, debug-tags, index |
| `photo.image-dir` | `PHOTO_IMAGE_DIR` | `../pics` | Published image files |
| `photo.inference-url` | `PHOTO_INFERENCE_URL` | `http://127.0.0.1:8001` | Inference service base URL |
| `photo.delete-retention-days` | `PHOTO_DELETE_RETENTION_DAYS` | `30` | Trash retention |
| `photo.cleanup-cron` | `PHOTO_CLEANUP_CRON` | `0 15 3 * * *` | Daily 03:15 purge |
| `spring.servlet.multipart.max-file-size` | — | `20MB` | Upload cap |

CORS (`WebConfig`) allows only `http://localhost:3000` and `http://127.0.0.1:3000` on `/api/**`. Adding a different frontend host requires editing this list.

### Inference service (`inference-service/run.ps1` + `app/model.py`)

| Variable | Default | Notes |
| --- | --- | --- |
| `CLIP_MODEL_ID` | `OFA-Sys/chinese-clip-vit-base-patch16` | HF model id |
| `CLIP_DEVICE` | `auto` | `auto` = CUDA if available else CPU; also `cpu` / `cuda` |
| `CLIP_MODEL_CACHE` / `HF_HOME` | `inference-service/.cache/models` | Set by `run.ps1` |
| `FAISS_INDEX_DIR` | `backend/data/index` | Set by `run.ps1`; must match Java `photo.data-dir/index` |
| `DISABLE_SAFETENSORS_CONVERSION` | `true` | Forces pickle weights (`use_safetensors=False`) |
| `KMP_DUPLICATE_LIB_OK` | `TRUE` | Suppresses Intel OpenMP conflict |

`setup.ps1` honors `PHOTOREF_PYTHON` to override the Python used to create `.venv`.

## Tests

- **Java**: `photo-tagging` has a plain JUnit 5 unit test for `TaggingService.analyzeText` (Chinese input → expected tags after synonym expansion). `photo-app` has `ApplicationSmokeTest` (`@SpringBootTest` + `@AutoConfigureMockMvc`) that overrides `photo.inference-url` to an unreachable port, asserting the health endpoint reports `degraded` and that deleting an unknown photo returns 404. Coverage is intentionally light.
- **Python**: `inference-service/tests/test_index_store.py` is a single round-trip test of `FaissIndexStore` (upsert → search → remove) using a temp `FAISS_INDEX_DIR` and 3-D vectors. No tests exercise the CLIP encoder or the HTTP endpoints.

## Data migration

Stop all services, then copy three directories: `backend/data` (SQLite + FAISS indexes + trash), `pics/`, and `inference-service/.cache/models`. SQLite stores image paths relative to `pics/`, so the copy is machine-independent.
