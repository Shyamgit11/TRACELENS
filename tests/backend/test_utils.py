import random

import numpy as np
import pytest
from app.core.config import Settings
from app.utils.cursor import decode_cursor, encode_cursor
from app.utils.fingerprint import fingerprint, template_of
from app.utils.histogram import BOUNDS, BUCKETS, percentile
from app.utils.redaction import redact, redact_text
from pydantic import ValidationError
from tracelens_sdk import client as sdk


def test_sdk_and_server_agree_on_buckets():
    assert sdk.BOUNDS == BOUNDS


def test_merged_histograms_give_the_right_percentile_and_averaging_does_not():
    rng = random.Random(1)
    quiet = [rng.uniform(10, 40) for _ in range(50)]
    busy = [rng.uniform(300, 900) for _ in range(5000)]

    def histogram(values):
        counts = [0] * BUCKETS
        for v in values:
            counts[int(np.searchsorted(BOUNDS, v))] += 1
        return counts

    a, b = histogram(quiet), histogram(busy)
    truth = float(np.percentile(quiet + busy, 95))
    merged = percentile([x + y for x, y in zip(a, b, strict=True)], 0.95)
    averaged = (percentile(a, 0.95) + percentile(b, 0.95)) / 2
    assert merged == pytest.approx(truth, rel=0.1)
    assert abs(averaged - truth) > 300


def test_percentile_edges():
    assert percentile([0] * BUCKETS, 0.95) is None
    assert percentile([0] * (BUCKETS - 1) + [3], 0.5) == BOUNDS[-1]


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Order 4412 failed after 3.5 s", "Order 9 failed after 12 s"),
        ("No route to 10.0.0.4:5432", "No route to 172.16.9.1:5432"),
        (
            "Bad id 3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90",
            "Bad id 0b7d4e8a-1111-4e8a-9c21-7d4e5f6a8b90",
        ),
        ("User 'asha' not found", "User 'ravi' not found"),
    ],
)
def test_similar_messages_share_a_fingerprint(a, b):
    assert fingerprint(template_of(a), "ERROR") == fingerprint(template_of(b), "ERROR")


def test_different_errors_stay_apart():
    assert template_of("Connection refused") != template_of("Connection reset")
    assert fingerprint("x", "ERROR") != fingerprint("x", "WARNING")


@pytest.mark.parametrize(
    ("text", "secret"),
    [
        ("login password=hunter2secret ok", "hunter2secret"),
        ("Authorization: Bearer abcdef1234567890", "abcdef1234567890"),
        ("postgresql://app:s3cretpw@db:5432/x", "s3cretpw"),
        ("key AKIAIOSFODNN7EXAMPLE used", "AKIAIOSFODNN7EXAMPLE"),
        ("mail asha@example.com bounced", "asha@example.com"),
        ("card 4111 1111 1111 1111 declined", "4111 1111 1111 1111"),
        ("tl_1a2b3c4d_abcdefghijklmnopqrstuvwxyz0123", "abcdefghijklmnopqrstuvwxyz0123"),
        ('{"api_key": "zzz-very-private"}', "zzz-very-private"),
    ],
)
def test_secrets_are_redacted(text, secret):
    assert secret not in redact_text(text)


def test_redaction_keeps_ordinary_text():
    text = "Order 4111111111111112 took 53 ms on 10.0.0.4"  # Fails the card checksum.
    assert redact_text(text) == text


def test_redaction_of_nested_data():
    out = redact({"user": {"password": "x", "id": 4}, "list": ["token=abcdef"]})
    assert out == {"user": {"password": "[REDACTED]", "id": 4}, "list": ["token=[REDACTED]"]}


def test_cursor_round_trip():
    from datetime import UTC, datetime

    now = datetime.now(UTC)
    assert decode_cursor(encode_cursor(now, 7)) == (now, 7)


def test_production_refuses_default_secrets():
    with pytest.raises(ValidationError, match="JWT_SECRET"):
        Settings(environment="production", cookie_secure=True)
    with pytest.raises(ValidationError, match="database password"):
        Settings(environment="production", cookie_secure=True, jwt_secret="x" * 40)
