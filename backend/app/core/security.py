"""Passwords, tokens and API keys.

Passwords are low-entropy, so they get a slow hash (Argon2id). API keys and refresh tokens
are 256-bit random values, so a fast SHA-256 is enough: there is nothing to guess.
"""

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import get_settings
from app.core.errors import Unauthorized

_hasher = PasswordHasher()
# Verified when the email is unknown, so response time does not reveal which emails exist.
_DUMMY_HASH = _hasher.hash("timing-equaliser")
API_KEY_PREFIX = "tl"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerificationError, InvalidHashError):
        return False


def create_access_token(user_id: uuid.UUID) -> str:
    settings, now = get_settings(), datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_minutes),
        "type": "access",
    }
    return jwt.encode(payload, settings.jwt_secret.get_secret_value(), algorithm="HS256")


def read_access_token(token: str) -> uuid.UUID:
    try:
        payload = jwt.decode(
            token,
            get_settings().jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            options={"require": ["exp", "sub", "type"]},
        )
        if payload["type"] != "access":
            raise Unauthorized("Wrong token type")
        return uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, ValueError) as exc:
        raise Unauthorized("Your session has expired. Sign in again.") from exc


def new_secret() -> str:
    return secrets.token_urlsafe(32)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def digest_matches(value: str, expected: str) -> bool:
    return hmac.compare_digest(digest(value), expected)


def new_api_key() -> tuple[str, str, str]:
    """Return (full key, public prefix, hash). The full key is shown once and never stored."""
    prefix = secrets.token_hex(4)
    full = f"{API_KEY_PREFIX}_{prefix}_{new_secret()}"
    return full, prefix, digest(full)


def api_key_prefix(key: str) -> str | None:
    parts = key.split("_", 2)
    return parts[1] if len(parts) == 3 and parts[0] == API_KEY_PREFIX else None
