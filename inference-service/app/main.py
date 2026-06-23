from __future__ import annotations

import os
from pathlib import Path
import shutil
import tempfile

from fastapi import FastAPI, File, Response, UploadFile
from pydantic import BaseModel, Field

from app.index_store import FaissIndexStore
from app.model import MODEL_CACHE, MODEL_ID, get_encoder
from app.taxonomy import classify, label_vectors, reload_taxonomy

app = FastAPI(title="PhotoRef Local Inference", version="0.1.0", docs_url=None, redoc_url=None)
store = FaissIndexStore()


@app.on_event("startup")
def preload_model() -> None:
    get_encoder()
    label_vectors()


class TextRequest(BaseModel):
    text: str = Field(min_length=1)


class UpsertRequest(BaseModel):
    id: str
    vectorId: int
    vectors: dict[str, list[float]]


class RemoveRequest(BaseModel):
    id: str
    vectorId: int


class SearchRequest(BaseModel):
    vector: list[float]
    kinds: list[str]
    topK: int = Field(default=200, ge=1, le=1000)


@app.get("/internal/v1/health")
def health() -> dict:
    return {"status": "ok", "modelId": MODEL_ID, "modelCache": str(MODEL_CACHE), "index": store.status()}


@app.post("/internal/v1/taxonomy/reload")
def taxonomy_reload() -> dict:
    return {"status": "ok", **reload_taxonomy()}


@app.post("/internal/v1/embed/text")
def embed_text(request: TextRequest) -> dict:
    vector = get_encoder().encode_texts([request.text.strip()])[0]
    return {"vector": vector.tolist(), "modelId": MODEL_ID}


@app.post("/internal/v1/analyze/image")
def analyze_image(image: UploadFile = File(...)) -> dict:
    suffix = Path(image.filename or "upload.jpg").suffix or ".jpg"
    fd, temporary_name = tempfile.mkstemp(prefix="photoref-", suffix=suffix)
    os.close(fd)
    temporary = Path(temporary_name)
    try:
        with temporary.open("wb") as output:
            shutil.copyfileobj(image.file, output)
        vector = get_encoder().encode_image(temporary)
        return {"vector": vector.tolist(), "tags": classify(vector), "modelId": MODEL_ID}
    finally:
        temporary.unlink(missing_ok=True)

@app.post("/internal/v1/index/upsert")
def upsert(request: UpsertRequest) -> Response:
    store.upsert(request.id, request.vectorId, request.vectors)
    return Response(status_code=204)


@app.post("/internal/v1/index/remove")
def remove(request: RemoveRequest) -> Response:
    store.remove(request.vectorId)
    return Response(status_code=204)


@app.post("/internal/v1/index/search")
def search(request: SearchRequest) -> dict:
    return {"results": store.search(request.vector, request.kinds, request.topK)}
