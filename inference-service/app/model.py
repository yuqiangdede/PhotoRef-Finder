from __future__ import annotations

import os
from pathlib import Path
from threading import Lock
from typing import Sequence

import numpy as np
from PIL import Image

SERVICE_ROOT = Path(__file__).resolve().parents[1]
MODEL_ID = os.getenv("CLIP_MODEL_ID", "OFA-Sys/chinese-clip-vit-base-patch16")
_LEGACY_TRANSFORMERS_CACHE = os.environ.pop("TRANSFORMERS_CACHE", None)
MODEL_CACHE = Path(
    os.getenv("CLIP_MODEL_CACHE")
    or os.getenv("HF_HOME")
    or _LEGACY_TRANSFORMERS_CACHE
    or SERVICE_ROOT / ".cache" / "models"
).resolve()
os.environ.setdefault("HF_HOME", str(MODEL_CACHE))
os.environ.setdefault("DISABLE_SAFETENSORS_CONVERSION", "true")


class ChineseClipEncoder:
    def __init__(self) -> None:
        import torch
        from transformers import ChineseCLIPModel, ChineseCLIPProcessor

        self.torch = torch
        requested = os.getenv("CLIP_DEVICE", "auto").lower()
        self.device = ("cuda" if torch.cuda.is_available() else "cpu") if requested == "auto" else requested
        if self.device == "cuda" and not torch.cuda.is_available():
            self.device = "cpu"
        if self.device not in {"cpu", "cuda"}:
            raise ValueError("CLIP_DEVICE must be auto, cpu, or cuda")
        MODEL_CACHE.mkdir(parents=True, exist_ok=True)
        self.processor = ChineseCLIPProcessor.from_pretrained(MODEL_ID, cache_dir=MODEL_CACHE, use_fast=False)
        dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.model = ChineseCLIPModel.from_pretrained(
            MODEL_ID, cache_dir=MODEL_CACHE, dtype=dtype, use_safetensors=False
        ).to(self.device)
        self.model.eval()
        self.text_max_length = resolve_text_max_length(self.model, self.processor)

    def encode_texts(self, texts: Sequence[str]) -> np.ndarray:
        inputs = self.processor(
            text=list(texts),
            padding=True,
            truncation=True,
            max_length=self.text_max_length,
            return_tensors="pt",
        )
        inputs = {key: value.to(self.device) for key, value in inputs.items()}
        with self.torch.inference_mode():
            output = self.model.text_model(**inputs, return_dict=True)
            features = self.model.text_projection(output.last_hidden_state[:, 0, :])
        return normalize(features.float().cpu().numpy())

    def encode_image(self, path: Path) -> np.ndarray:
        with Image.open(path) as source:
            image = source.convert("RGB")
            inputs = self.processor(images=[image], return_tensors="pt")
        inputs = {key: value.to(self.device) for key, value in inputs.items()}
        with self.torch.inference_mode():
            features = self.model.get_image_features(**inputs)
        return normalize(features.float().cpu().numpy())[0]


def normalize(vectors: np.ndarray) -> np.ndarray:
    values = np.asarray(vectors, dtype=np.float32)
    norms = np.linalg.norm(values, axis=1, keepdims=True)
    if np.any(norms == 0) or not np.isfinite(values).all():
        raise RuntimeError("Chinese-CLIP produced an invalid vector")
    return values / norms


def resolve_text_max_length(model, processor) -> int:
    candidates: list[int] = []
    text_config = getattr(getattr(model, "config", None), "text_config", None)
    text_limit = getattr(text_config, "max_position_embeddings", None)
    if isinstance(text_limit, int) and text_limit > 0:
        candidates.append(text_limit)

    tokenizer = getattr(processor, "tokenizer", None)
    tokenizer_limit = getattr(tokenizer, "model_max_length", None)
    if isinstance(tokenizer_limit, int) and 0 < tokenizer_limit < 1_000_000:
        candidates.append(tokenizer_limit)

    return min(candidates) if candidates else 512


_encoder: ChineseClipEncoder | None = None
_lock = Lock()


def get_encoder() -> ChineseClipEncoder:
    global _encoder
    if _encoder is None:
        with _lock:
            if _encoder is None:
                _encoder = ChineseClipEncoder()
    return _encoder
