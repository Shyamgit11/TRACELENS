"""Project isolation and roles."""

import re
import uuid

import pytest
from app.main import app

ROUTES = [
    (method.upper(), path)
    for path, item in app.openapi()["paths"].items()
    if "{project_id}" in path
    for method in item
]
BODIES = {
    "members": {"email": "x@example.com", "role": "viewer"},
    "api-keys": {"name": "k"},
    "events": {"body": "n"},
    "memory": {"cause": "c", "resolution": "r"},
}


def _fill(path, project_id):
    return re.sub(
        r"\{\w+\}", lambda m: project_id if m[0] == "{project_id}" else str(uuid.uuid4()), path
    )


def test_there_are_project_routes():
    assert len(ROUTES) > 25


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_outsiders_cannot_reach_any_project_route(make_account, method, path):
    owner, outsider = make_account("Owner"), make_account("Outsider")
    url = _fill(path, owner.project_id)
    assert outsider(method, url, json={}).status_code == 404
    assert owner.http.request(method, url, json={}).status_code == 401


def test_objects_of_another_project_are_not_found_through_your_own(make_account):
    owner, outsider = make_account("Owner"), make_account("Outsider")
    owner.ingest("heartbeats", {})
    incident = owner(
        "POST",
        "incidents",
        json={"title": "Secret incident", "severity": "low", "service_id": owner.service_id()},
    ).json()
    for path in (
        f"incidents/{incident['id']}",
        f"incidents/{incident['id']}/events",
        f"incidents/{incident['id']}/similar",
    ):
        assert outsider("GET", path).status_code == 404
    assert outsider("GET", f"logs?service_id={owner.service_id()}").status_code == 404
    assert (
        outsider(
            "PATCH", f"incidents/{incident['id']}", json={"version": 1, "status": "resolved"}
        ).status_code
        == 404
    )


def test_roles(make_account):
    admin, other = make_account("Admin"), make_account("Other")
    admin.ingest("heartbeats", {})
    service_id = admin.service_id()
    added = admin("POST", "members", json={"email": other.email, "role": "viewer"})
    assert added.status_code == 201
    other.project_id = admin.project_id
    new = {"title": "Something broke", "severity": "low", "service_id": service_id}

    assert other("GET", "incidents").status_code == 200
    assert other("POST", "incidents", json=new).status_code == 403
    assert other("GET", "api-keys").status_code == 403

    admin("PATCH", f"members/{other.user_id}", json={"role": "engineer"})
    assert other("POST", "incidents", json=new).status_code == 201
    assert other("POST", "api-keys", json={"name": "x"}).status_code == 403


def test_a_project_keeps_one_admin(account):
    r = account("PATCH", f"members/{account.user_id}", json={"role": "viewer"})
    assert r.status_code == 400
    assert account("DELETE", f"members/{account.user_id}").status_code == 400


def test_api_keys_cannot_read_and_tokens_cannot_ingest(account):
    url = f"/api/v1/projects/{account.project_id}/logs"
    assert account.http.get(url, headers={"X-API-Key": account.key}).status_code == 401
    assert (
        account(
            "POST",
            "/api/v1/ingest/logs",
            json={"batch_id": str(uuid.uuid4()), "service": "x", "items": [{}]},
        ).status_code
        == 401
    )


def test_api_key_lifecycle(account, session):
    from app.models.identity import ApiKey

    keys = account("GET", "api-keys").json()
    assert "key" not in keys[0] and account.key not in str(keys)
    stored = session.get(ApiKey, uuid.UUID(keys[0]["id"]))
    assert account.key not in (stored.key_hash, stored.prefix)
    assert account.ingest("heartbeats", {}).status_code == 202
    tampered = account.key[:-1] + ("a" if account.key[-1] != "a" else "b")
    assert account.ingest("heartbeats", {}, key=tampered).status_code == 401
    assert account("DELETE", f"api-keys/{keys[0]['id']}").status_code == 204
    assert account.ingest("heartbeats", {}).status_code == 401


def test_live_ticket_works_once(account):
    ticket = account("POST", "live-ticket").json()["ticket"]
    with account.http.websocket_connect(f"/api/v1/live?ticket={ticket}") as socket:
        assert socket.receive_json() == {"topic": "ready"}
        account.ingest("deployments", {"version": "2", "deployed_at": "2026-01-01T00:00:00Z"})
        assert socket.receive_json()["topic"] == "deployments"
    from starlette.websockets import WebSocketDisconnect

    with (
        pytest.raises(WebSocketDisconnect),
        account.http.websocket_connect(f"/api/v1/live?ticket={ticket}") as socket,
    ):
        socket.receive_json()
