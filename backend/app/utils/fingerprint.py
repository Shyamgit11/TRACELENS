"""Group similar messages by replacing the parts that vary with placeholders."""

import hashlib
import re

_RULES: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I),
        "<uuid>",
    ),
    (re.compile(r"\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?"), "<time>"),
    (re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b"), "<ip>"),
    (re.compile(r"\b0x[0-9a-f]+\b", re.I), "<hex>"),
    (re.compile(r"\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b", re.I), "<hex>"),
    (re.compile(r"\"[^\"]{1,200}\"|'[^']{1,200}'"), "<str>"),
    (re.compile(r"(?<![A-Za-z])\d+(?:\.\d+)?"), "<n>"),
]


def template_of(message: str) -> str:
    text = message.strip().splitlines()[0][:500] if message.strip() else ""
    for pattern, placeholder in _RULES:
        text = pattern.sub(placeholder, text)
    return re.sub(r"\s+", " ", text)


def fingerprint(template: str, level: str) -> str:
    return hashlib.sha256(f"{level}|{template}".encode()).hexdigest()[:32]
