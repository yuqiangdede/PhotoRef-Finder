import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.model import ChineseClipEncoder, resolve_text_max_length


class FakeTensor:
    def __init__(self, payload):
        self.payload = payload

    def __getitem__(self, item):
        return FakeTensor(np.asarray(self.payload)[item].tolist())

    def to(self, _device):
        return self

    def float(self):
        return self

    def cpu(self):
        return self

    def numpy(self):
        return np.asarray(self.payload, dtype=np.float32)


class FakeTorch:
    class _InferenceMode:
        def __enter__(self):
            return None

        def __exit__(self, exc_type, exc, tb):
            return False

    def inference_mode(self):
        return self._InferenceMode()


class RecordingProcessor:
    def __init__(self):
        self.calls = []
        self.tokenizer = SimpleNamespace(model_max_length=999999999)

    def __call__(self, **kwargs):
        self.calls.append(kwargs)
        return {"input_ids": FakeTensor([[101, 102]]), "attention_mask": FakeTensor([[1, 1]])}


class FakeTextModel:
    def __call__(self, **kwargs):
        input_ids = kwargs["input_ids"].payload
        batch = len(input_ids)
        hidden = [[[3.0, 4.0]] for _ in range(batch)]
        return SimpleNamespace(last_hidden_state=FakeTensor(hidden))


class FakeProjection:
    def __call__(self, tensor):
        rows = np.asarray(tensor.payload, dtype=np.float32).reshape(1, -1).tolist()
        return FakeTensor(rows)


def test_resolve_text_max_length_prefers_model_limit():
    model = SimpleNamespace(config=SimpleNamespace(text_config=SimpleNamespace(max_position_embeddings=512)))
    processor = SimpleNamespace(tokenizer=SimpleNamespace(model_max_length=999999999))
    assert resolve_text_max_length(model, processor) == 512


def test_encode_texts_truncates_to_model_limit():
    encoder = ChineseClipEncoder.__new__(ChineseClipEncoder)
    encoder.device = "cpu"
    encoder.torch = FakeTorch()
    encoder.processor = RecordingProcessor()
    encoder.model = SimpleNamespace(text_model=FakeTextModel(), text_projection=FakeProjection())
    encoder.text_max_length = 512

    vectors = encoder.encode_texts(["x" * 5000])

    assert vectors.shape == (1, 2)
    assert np.allclose(vectors[0], np.array([0.6, 0.8], dtype=np.float32))
    assert encoder.processor.calls[0]["truncation"] is True
    assert encoder.processor.calls[0]["max_length"] == 512
