from __future__ import annotations

import json
import os
from pathlib import Path
from threading import RLock

os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

import faiss
import numpy as np

SERVICE_ROOT = Path(__file__).resolve().parents[1]
INDEX_DIR = Path(os.getenv("FAISS_INDEX_DIR", SERVICE_ROOT.parent / "backend" / "data" / "index")).resolve()
KINDS = ("image", "caption", "tag_text")


class FaissIndexStore:
    def __init__(self) -> None:
        self.lock = RLock()
        self.indexes: dict[str, faiss.Index] = {}
        self.ids: dict[int, str] = {}
        self.dimension: int | None = None
        INDEX_DIR.mkdir(parents=True, exist_ok=True)
        self._load()

    def upsert(self, photo_id: str, vector_id: int, vectors: dict[str, list[float]]) -> None:
        arrays = {kind: self._vector(vectors[kind]) for kind in KINDS}
        dimensions = {array.shape[1] for array in arrays.values()}
        if len(dimensions) != 1:
            raise ValueError("all embedding dimensions must match")
        dimension = dimensions.pop()
        with self.lock:
            self._ensure_indexes(dimension)
            ids = np.asarray([vector_id], dtype=np.int64)
            for kind, array in arrays.items():
                self.indexes[kind].remove_ids(ids)
                self.indexes[kind].add_with_ids(array, ids)
            self.ids[vector_id] = photo_id
            self._publish()

    def remove(self, vector_id: int) -> None:
        with self.lock:
            ids = np.asarray([vector_id], dtype=np.int64)
            for index in self.indexes.values():
                index.remove_ids(ids)
            self.ids.pop(vector_id, None)
            self._publish()

    def search(self, vector: list[float], kinds: list[str], top_k: int) -> list[dict]:
        query = self._vector(vector)
        with self.lock:
            if not self.indexes:
                return []
            if query.shape[1] != self.dimension:
                raise ValueError("query embedding dimension does not match index")
            combined: dict[str, dict[str, float]] = {}
            for kind in kinds:
                if kind not in KINDS:
                    raise ValueError(f"unknown index kind: {kind}")
                scores, ids = self.indexes[kind].search(query, min(top_k, max(1, self.indexes[kind].ntotal)))
                for score, vector_id in zip(scores[0], ids[0], strict=True):
                    if vector_id < 0 or int(vector_id) not in self.ids:
                        continue
                    photo_id = self.ids[int(vector_id)]
                    combined.setdefault(photo_id, {})[kind] = round(float(max(0.0, min(1.0, score))), 6)
            results = [{"id": photo_id, "scores": scores} for photo_id, scores in combined.items()]
            results.sort(key=lambda item: max(item["scores"].values(), default=0), reverse=True)
            return results[:top_k]

    def status(self) -> dict:
        return {"ready": True, "itemCount": len(self.ids), "dimension": self.dimension, "indexDir": str(INDEX_DIR)}

    def _ensure_indexes(self, dimension: int) -> None:
        if self.dimension is not None and self.dimension != dimension:
            raise ValueError("embedding dimension changed; clear or rebuild the FAISS index")
        if not self.indexes:
            self.dimension = dimension
            self.indexes = {kind: faiss.IndexIDMap2(faiss.IndexFlatIP(dimension)) for kind in KINDS}

    def _vector(self, values) -> np.ndarray:
        vector = np.asarray(values, dtype=np.float32).reshape(1, -1)
        if vector.shape[1] == 0 or not np.isfinite(vector).all():
            raise ValueError("embedding is empty or invalid")
        norm = np.linalg.norm(vector)
        if norm == 0:
            raise ValueError("embedding is zero")
        return vector / norm

    def _load(self) -> None:
        manifest = INDEX_DIR / "manifest.json"
        if not manifest.exists():
            return
        payload = json.loads(manifest.read_text(encoding="utf-8"))
        self.dimension = int(payload["dimension"])
        self.ids = {int(key): value for key, value in payload.get("ids", {}).items()}
        loaded = {}
        for kind in KINDS:
            path = INDEX_DIR / f"{kind}.faiss"
            if not path.exists():
                raise RuntimeError(f"FAISS snapshot is incomplete: {path}")
            loaded[kind] = faiss.read_index(str(path))
        self.indexes = loaded

    def _publish(self) -> None:
        if not self.indexes:
            return
        for kind, index in self.indexes.items():
            target = INDEX_DIR / f"{kind}.faiss"
            temporary = target.with_suffix(".faiss.tmp")
            faiss.write_index(index, str(temporary))
            os.replace(temporary, target)
        manifest = INDEX_DIR / "manifest.json"
        temporary = manifest.with_suffix(".json.tmp")
        temporary.write_text(json.dumps({"version": 1, "dimension": self.dimension, "ids": self.ids}, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temporary, manifest)
