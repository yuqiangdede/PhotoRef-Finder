from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import taxonomy


def test_reload_taxonomy_refreshes_labels_and_cache(tmp_path, monkeypatch):
    class StubEncoder:
        def encode_texts(self, texts):
            return np.ones((len(texts), 2), dtype=np.float32)

    taxonomy_path = tmp_path / "taxonomy.yml"
    taxonomy_path.write_text(
        yaml.safe_dump(
            {
                "categories": [
                    {"key": "scene", "label": "场景", "tags": ["街道"]},
                ]
            },
            allow_unicode=True,
            sort_keys=False,
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(taxonomy, "_TAXONOMY_PATH", str(taxonomy_path))
    monkeypatch.setattr(taxonomy, "get_encoder", lambda: StubEncoder())

    taxonomy.reload_taxonomy()
    before_keys, _ = taxonomy.label_vectors()
    assert ("scene", "街道") in before_keys
    assert ("scene", "夜景") not in before_keys

    taxonomy_path.write_text(
        yaml.safe_dump(
            {
                "categories": [
                    {"key": "scene", "label": "场景", "tags": ["街道", "夜景"]},
                ]
            },
            allow_unicode=True,
            sort_keys=False,
        ),
        encoding="utf-8",
    )

    result = taxonomy.reload_taxonomy()
    after_keys, _ = taxonomy.label_vectors()

    assert result == {"categories": 1, "tags": 2}
    assert ("scene", "夜景") in after_keys
