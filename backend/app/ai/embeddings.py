"""Local text embeddings. No telemetry leaves the machine.

- hashing: words and character n-grams hashed into 384 dimensions. It needs no download and
  matches shared vocabulary, not meaning: "timeout" and "slow response" stay unrelated.
- fastembed: BAAI/bge-small-en-v1.5, a neural model that captures meaning. It is downloaded on
  first use and needs the `embeddings` extra.
"""

import re
from functools import lru_cache
from typing import Protocol

import numpy as np
from sklearn.feature_extraction.text import HashingVectorizer

from app.core.config import get_settings
from app.models.incident import EMBEDDING_DIM

_NOISE = re.compile(r"<\w+>")


class Embedder(Protocol):
    name: str

    def embed(self, text: str) -> list[float]: ...


class HashingEmbedder:
    name = "hashing-v1"

    def __init__(self) -> None:
        shared = {"n_features": EMBEDDING_DIM, "norm": None, "alternate_sign": True}
        self._words = HashingVectorizer(
            analyzer="word", ngram_range=(1, 2), stop_words="english", **shared
        )
        self._chars = HashingVectorizer(analyzer="char_wb", ngram_range=(3, 5), **shared)

    def embed(self, text: str) -> list[float]:
        text = _NOISE.sub(" ", text.replace("_", " ")).lower()
        vector = np.zeros(EMBEDDING_DIM)
        for vectorizer, weight in ((self._words, 0.7), (self._chars, 0.3)):
            part = vectorizer.transform([text]).toarray()[0]
            part = np.sign(part) * np.log1p(np.abs(part))
            if norm := np.linalg.norm(part):
                vector += weight * part / norm
        norm = np.linalg.norm(vector)
        if not norm:
            raise ValueError("cannot embed empty text")
        return (vector / norm).tolist()


class FastEmbedder:
    name = "bge-small-en-v1.5"

    def __init__(self) -> None:
        from fastembed import TextEmbedding  # Optional dependency.

        self._model = TextEmbedding("BAAI/bge-small-en-v1.5")

    def embed(self, text: str) -> list[float]:
        return next(iter(self._model.embed([text]))).tolist()


@lru_cache
def get_embedder() -> Embedder:
    if get_settings().embedding_provider == "fastembed":
        return FastEmbedder()
    return HashingEmbedder()
