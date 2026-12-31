import pytest
from app.ai.embeddings import HashingEmbedder

from tests.backend.conftest import log


@pytest.fixture
def incident(account):
    account.ingest("heartbeats", {})
    account.ingest("logs", {"items": [log("Database connection failed: refused", ago=30)]})
    r = account(
        "POST",
        "incidents",
        json={
            "title": "High error rate on payments",
            "severity": "high",
            "service_id": account.service_id(),
        },
    )
    assert r.status_code == 201
    return r.json()


def patch(account, incident, **changes):
    return account(
        "PATCH", f"incidents/{incident['id']}", json={"version": incident["version"], **changes}
    )


def test_manual_incident_copies_related_logs(incident):
    assert incident["number"] == 1 and incident["status"] == "open"
    assert [x["message"] for x in incident["logs"]] == ["Database connection failed: refused"]


def test_numbers_count_up_per_project(account, incident):
    body = {"title": "Another one", "severity": "low", "service_id": account.service_id()}
    assert account("POST", "incidents", json=body).json()["number"] == 2


def test_status_flow_and_history(account, incident):
    assert patch(account, incident, status="closed").status_code == 400
    for status in ("investigating", "resolved", "closed"):
        r = patch(account, incident, status=status)
        assert r.status_code == 200, r.text
        incident = r.json()
    assert incident["allowed_statuses"] == [] and incident["resolved_at"]
    assert patch(account, incident, status="open").status_code == 400
    events = account("GET", f"incidents/{incident['id']}/events").json()
    assert [e["kind"] for e in events] == ["opened", "status", "status", "status"]
    assert events[1]["actor"]["name"] == "Asha"


def test_conflicting_edits_are_refused(account, incident):
    assert patch(account, incident, severity="low").status_code == 200
    r = patch(account, incident, severity="critical")
    assert r.status_code == 409 and r.json()["error"]["details"] == {"current_version": 2}


def test_assignment_needs_an_engineer_of_the_project(make_account, account, incident):
    stranger = make_account("Stranger")
    assert patch(account, incident, assignee_id=stranger.user_id).status_code == 400
    updated = patch(account, incident, assignee_id=account.user_id).json()
    assert updated["assignee"]["name"] == "Asha"
    assert patch(account, updated, assignee_id=None).json()["assignee"] is None


def test_notes(account, incident):
    url = f"incidents/{incident['id']}/events"
    assert account("POST", url, json={"body": "  "}).status_code == 422
    assert account("POST", url, json={"body": "Checked the pool"}).json()["kind"] == "note"


def test_only_a_resolved_incident_enters_memory(account, incident):
    url = f"incidents/{incident['id']}/memory"
    body = {"cause": "Pool exhausted by a job, password=abc123", "resolution": "Stopped the job"}
    assert account("POST", url, json=body).status_code == 400
    incident = patch(account, incident, status="resolved").json()
    assert account("POST", url, json=body).status_code == 204

    account.ingest("logs", {"items": [log("Database connection failed: refused", ago=1)]})
    twin = account(
        "POST",
        "incidents",
        json={
            "title": "High error rate on payments",
            "severity": "high",
            "service_id": account.service_id(),
        },
    ).json()
    found = account("GET", f"incidents/{twin['id']}/similar").json()
    assert found[0]["incident_id"] == incident["id"] and found[0]["similarity"] > 0.7
    assert "abc123" not in found[0]["cause"]
    # An incident is never similar to itself.
    assert account("GET", f"incidents/{incident['id']}/similar").json() == []


def test_memory_stays_inside_its_project(make_account, account, incident):
    resolved = patch(account, incident, status="resolved").json()
    account("POST", f"incidents/{resolved['id']}/memory", json={"cause": "c", "resolution": "r"})
    other = make_account("Other")
    other.ingest("heartbeats", {})
    other.ingest("logs", {"items": [log("Database connection failed: refused")]})
    twin = other(
        "POST",
        "incidents",
        json={
            "title": "High error rate on payments",
            "severity": "high",
            "service_id": other.service_id(),
        },
    ).json()
    assert other("GET", f"incidents/{twin['id']}/similar").json() == []


def test_hashing_embedder_ranks_shared_vocabulary_first():
    e = HashingEmbedder()

    def cosine(a, b):
        return sum(x * y for x, y in zip(e.embed(a), e.embed(b), strict=True))

    query = "database connection refused on payments"
    near = cosine(query, "payments lost its database connections: refused")
    assert near > cosine(query, "memory growing in the cart cache") + 0.2
