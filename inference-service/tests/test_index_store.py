import importlib
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def test_upsert_search_remove(tmp_path, monkeypatch):
    monkeypatch.setenv("FAISS_INDEX_DIR", str(tmp_path))
    import app.index_store as module
    module = importlib.reload(module)
    store = module.FaissIndexStore()
    vectors = {kind: [1.0, 0.0, 0.0] for kind in module.KINDS}
    store.upsert("photo-1", 11, vectors)
    assert store.search([1, 0, 0], ["image", "caption"], 20)[0]["id"] == "photo-1"
    store.remove(11)
    assert store.search([1, 0, 0], ["image"], 20) == []
