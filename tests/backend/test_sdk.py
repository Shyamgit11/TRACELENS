import json
import logging

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from tracelens_sdk import TraceLens


def lens(handler, **kwargs):
    return TraceLens(
        "http://server",
        "key",
        "shop",
        start=False,
        transport=httpx.MockTransport(handler),
        **kwargs,
    )


def test_middleware_records_route_templates_and_errors():
    sent = []
    client = lens(lambda r: sent.append((r.url.path, json.loads(r.content))) or httpx.Response(202))
    app = FastAPI()
    client.instrument(app)

    @app.get("/orders/{order_id}")
    def order(order_id: int):
        if order_id == 3:
            raise HTTPException(503)
        return {}

    http = TestClient(app)
    for n in (1, 2, 3):
        http.get(f"/orders/{n}")
    client.flush(include_open_window=True)
    items = [i for path, body in sent if path.endswith("metrics") for i in body["items"]]
    assert {i["endpoint"] for i in items} == {"GET /orders/{order_id}"}
    assert sum(i["request_count"] for i in items) == 3
    assert sum(i["error_count"] for i in items) == 1


def test_failed_batches_are_retried_with_the_same_id():
    ids, status = [], 503

    def handler(request):
        ids.append(json.loads(request.content)["batch_id"])
        return httpx.Response(status)

    client = lens(handler)
    client.log("ERROR", "boom")
    client.flush()
    status = 202
    client.flush()
    client.flush()
    assert len(ids) == 2 and ids[0] == ids[1]


def test_the_queue_is_bounded():
    client = lens(lambda r: httpx.Response(202), max_queue=10)
    for n in range(25):
        client.log("INFO", str(n))
    assert client.dropped == 15


def test_logging_handler_keeps_extra_fields():
    sent = []
    client = lens(lambda r: sent.append(json.loads(r.content)) or httpx.Response(202))
    logger = logging.getLogger("sdk-test")
    logger.propagate = False
    client.capture_logging(logger=logger)
    try:
        raise ValueError("bad")
    except ValueError:
        logger.exception("Charge failed", extra={"order_id": 4, "trace_id": "abc"})
    client.flush()
    item = sent[0]["items"][0]
    assert (item["level"], item["trace_id"]) == ("ERROR", "abc")
    assert item["attributes"]["order_id"] == 4 and "bad" in item["attributes"]["exception"]


def test_the_server_accepts_what_the_sdk_sends(account):
    responses = []

    def forward(request):
        r = account.http.request(
            request.method,
            request.url.path,
            content=request.content,
            headers={"X-API-Key": account.key, "content-type": "application/json"},
        )
        responses.append(r.json())
        return httpx.Response(r.status_code, json=r.json())

    client = lens(forward, simulated=True)
    client.record_request("GET /x", 12.5, False)
    client.record_request("GET /x", 99999, True)
    client.log("ERROR", "boom", order=1)
    client.deployment("1.2.3", commit="abc")
    client._sample_resources(__import__("time").time())
    client.flush(include_open_window=True)
    assert len(responses) == 3
    assert all(r["accepted"] and not r["rejected"] for r in responses), responses
