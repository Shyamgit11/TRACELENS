# TraceLens Python SDK

Sends logs, request metrics, resource usage and heartbeats to a TraceLens server.

```python
from fastapi import FastAPI
from tracelens_sdk import TraceLens

app = FastAPI()
lens = TraceLens(
    endpoint="http://localhost:8000",
    api_key="tl_...",  # Settings > API keys
    service="payments",
    environment="production",
    depends_on=["bank-gateway"],  # Services this one calls
)
lens.instrument(app)  # Request metrics
lens.capture_logging()  # Standard library logging
```

Everything is sent from a background thread, so a slow or missing TraceLens server never blocks
a request. The queue is bounded: when it is full the oldest logs are dropped and counted in
`lens.dropped`. A failed batch is retried with the same ID, so the server does not count it twice.

Add structured fields with `logger.error("Charge failed", extra={"order_id": 42})`.

Endpoints are recorded by route template (`/orders/{order_id}`), not by full path, which keeps the
number of series small and identifiers out of the metrics.
