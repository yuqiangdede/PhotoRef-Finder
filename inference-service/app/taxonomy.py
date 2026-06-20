from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import numpy as np
import yaml

from app.model import get_encoder

SERVICE_ROOT = Path(__file__).resolve().parents[1]
_TAXONOMY_PATH = os.getenv("TAXONOMY_PATH", str(SERVICE_ROOT.parent / "config" / "taxonomy.yml"))


def _load_taxonomy() -> dict[str, list[str]]:
    """Load the shared taxonomy YAML into {category_key: [tag, ...]}."""
    with open(_TAXONOMY_PATH, encoding="utf-8") as f:
        data = yaml.safe_load(f)
    return {cat["key"]: list(cat["tags"]) for cat in data["categories"]}


# Shape is identical to the previous hardcoded dict, so label_vectors() and classify() are unchanged.
TAXONOMY = _load_taxonomy()


@lru_cache(maxsize=1)
def label_vectors() -> tuple[list[tuple[str, str]], np.ndarray]:
    keys = [(category, label) for category, labels in TAXONOMY.items() for label in labels]
    prompts = [f"一张{label}的经典摄影作品" for _, label in keys]
    return keys, get_encoder().encode_texts(prompts)


def classify(vector: np.ndarray, threshold: float = 0.20, per_category: int = 3) -> dict:
    keys, vectors = label_vectors()
    scores = vectors @ vector
    grouped: dict[str, list[dict]] = {category: [] for category in TAXONOMY}
    for (category, label), score in zip(keys, scores, strict=True):
        grouped[category].append({"name": label, "confidence": round(float(max(0.0, score)), 4), "source": "clip-zero-shot"})
    for category, values in grouped.items():
        values.sort(key=lambda item: item["confidence"], reverse=True)
        selected = [item for item in values[:per_category] if item["confidence"] >= threshold]
        grouped[category] = selected or values[:1]
    return {"categories": grouped}
