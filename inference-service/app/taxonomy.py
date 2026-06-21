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


TAXONOMY = _load_taxonomy()
AUTO_TAG_CONFIDENCE_THRESHOLD = float(os.getenv("AUTO_TAG_CONFIDENCE_THRESHOLD", "0.30"))
AUTO_TAG_PER_CATEGORY = int(os.getenv("AUTO_TAG_PER_CATEGORY", "2"))
AUTO_TAG_MAX_TOTAL = int(os.getenv("AUTO_TAG_MAX_TOTAL", "7"))


def reload_taxonomy() -> dict[str, int]:
    global TAXONOMY
    TAXONOMY = _load_taxonomy()
    label_vectors.cache_clear()
    keys, _ = label_vectors()
    return {"categories": len(TAXONOMY), "tags": len(keys)}


@lru_cache(maxsize=1)
def label_vectors() -> tuple[list[tuple[str, str]], np.ndarray]:
    keys = [(category, label) for category, labels in TAXONOMY.items() for label in labels]
    prompts = [f"一张{label}的经典摄影作品" for _, label in keys]
    return keys, get_encoder().encode_texts(prompts)


def classify(
    vector: np.ndarray,
    threshold: float = AUTO_TAG_CONFIDENCE_THRESHOLD,
    per_category: int = AUTO_TAG_PER_CATEGORY,
    max_total: int = AUTO_TAG_MAX_TOTAL,
) -> dict:
    keys, vectors = label_vectors()
    scores = vectors @ vector
    grouped: dict[str, list[dict]] = {category: [] for category in TAXONOMY}
    for (category, label), score in zip(keys, scores, strict=True):
        grouped[category].append({"name": label, "confidence": round(float(max(0.0, score)), 4), "source": "clip-zero-shot"})
    selected_tags: list[tuple[str, dict]] = []
    for category, values in grouped.items():
        values.sort(key=lambda item: item["confidence"], reverse=True)
        selected_tags.extend(
            (category, item)
            for item in values[:per_category]
            if item["confidence"] >= threshold
        )
    selected_tags.sort(key=lambda pair: pair[1]["confidence"], reverse=True)
    selected_by_category: dict[str, list[dict]] = {category: [] for category in TAXONOMY}
    for category, item in selected_tags[:max_total]:
        selected_by_category[category].append(item)
    return {"categories": selected_by_category}
