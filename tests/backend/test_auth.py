from datetime import UTC, datetime, timedelta

import jwt
import pytest
from app.core.config import get_settings
from app.core.security import hash_password, verify_password
from app.main import app
from fastapi.testclient import TestClient

PASSWORD = "correct-horse-battery"


def test_password_hash_is_salted_argon2():
    a, b = hash_password(PASSWORD), hash_password(PASSWORD)
    assert a != b and a.startswith("$argon2id$")
    assert verify_password(PASSWORD, a) and not verify_password("wrong", a)
    assert not verify_password(PASSWORD, None)


def test_register_validates_and_rejects_duplicates(http, account):
    body = {"email": account.email.upper(), "name": "B", "password": PASSWORD}
    assert http.post("/api/v1/auth/register", json=body).status_code == 409
    short = http.post("/api/v1/auth/register", json={**body, "password": "short-pw"})
    assert short.status_code == 422
    assert "short-pw" not in short.text  # Errors never echo the password.


def test_login_failures_look_the_same(http, account):
    wrong = http.post("/api/v1/auth/login", json={"email": account.email, "password": "nope"})
    unknown = http.post("/api/v1/auth/login", json={"email": "x@example.com", "password": "nope"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json()["error"]["message"] == unknown.json()["error"]["message"]


def _forge(account, secret=None, **changes):
    payload = {
        "sub": account.user_id,
        "type": "access",
        "exp": datetime.now(UTC) + timedelta(minutes=5),
        **changes,
    }
    return jwt.encode(payload, secret or get_settings().jwt_secret.get_secret_value(), "HS256")


@pytest.mark.parametrize("case", ["expired", "wrong_secret", "wrong_type", "none_algorithm"])
def test_bad_tokens_are_rejected(account, case):
    if case == "expired":
        account.token = _forge(account, exp=datetime.now(UTC) - timedelta(seconds=1))
    elif case == "wrong_secret":
        account.token = _forge(account, secret="y" * 40)
    elif case == "wrong_type":
        account.token = _forge(account, type="refresh")
    else:
        account.token = jwt.encode(
            {"sub": account.user_id, "type": "access", "exp": 9999999999}, None, "none"
        )
    assert account("GET", "/api/v1/auth/me").status_code == 401


def test_refresh_rotates_and_replay_ends_the_session(account):
    client = TestClient(app)
    client.post("/api/v1/auth/login", json={"email": account.email, "password": PASSWORD})
    old = client.cookies["tracelens_refresh"]
    assert client.post("/api/v1/auth/refresh").status_code == 200
    new = client.cookies["tracelens_refresh"]
    assert new != old

    thief = TestClient(app, cookies={"tracelens_refresh": old})
    assert thief.post("/api/v1/auth/refresh").status_code == 401
    assert client.post("/api/v1/auth/refresh").status_code == 401  # The whole family is revoked.


def test_refresh_cookie_flags_and_logout(account):
    client = TestClient(app)
    r = client.post("/api/v1/auth/login", json={"email": account.email, "password": PASSWORD})
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/v1/auth" in cookie
    token = client.cookies["tracelens_refresh"]
    assert client.post("/api/v1/auth/logout").status_code == 204
    again = TestClient(app, cookies={"tracelens_refresh": token})
    assert again.post("/api/v1/auth/refresh").status_code == 401


def test_auth_rate_limit(http, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_auth_per_minute", 3)
    body = {"email": "x@example.com", "password": "nope"}
    codes = [http.post("/api/v1/auth/login", json=body) for _ in range(4)]
    assert [r.status_code for r in codes] == [401, 401, 401, 429]
    assert int(codes[-1].headers["retry-after"]) >= 1
