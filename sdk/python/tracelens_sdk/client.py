from __future__ import annotations

import atexit
import bisect
import logging
import os
import random
import socket
import threading
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any

import httpx
import psutil

# Must match backend/app/utils/histogram.py. A test compares the two.
BOUNDS = (5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000)
WINDOW = 10
HEARTBEAT = 15
_LEVELS = {
    logging.DEBUG: "DEBUG",
    logging.INFO: "INFO",
    logging.WARNING: "WARNING",
    logging.ERROR: "ERROR",
    logging.CRITICAL: "CRITICAL",
}
_RESERVED = set(vars(logging.makeLogRecord({}))) | {
    "message",
    "asctime",
    "taskName",
    "color_message",
}
_internal = logging.getLogger("tracelens_sdk")


def _iso(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat()


class _Window:
    __slots__ = ("count", "errors", "histogram", "total")

    def __init__(self) -> None:
        self.count = self.errors = 0
        self.total = 0.0
        self.histogram = [0] * (len(BOUNDS) + 1)


class TraceLens:
    def __init__(
        self,
        endpoint: str,
        api_key: str,
        service: str,
        environment: str = "production",
        depends_on: list[str] | None = None,
        instance: str | None = None,
        simulated: bool = False,
        memory_limit_mb: float | None = None,
        max_queue: int = 10_000,
        transport: httpx.BaseTransport | None = None,
        start: bool = True,
    ) -> None:
        self.source: dict[str, Any] = {
            "service": service,
            "environment": environment,
            "instance": instance or socket.gethostname(),
            "simulated": simulated,
        }
        self.depends_on = depends_on or []
        self.dropped = 0
        self._memory_limit = memory_limit_mb * 1024 * 1024 if memory_limit_mb else None
        self._logs: deque[dict[str, Any]] = deque()
        self._windows: dict[tuple[int, str], _Window] = defaultdict(_Window)
        self._resources: list[dict[str, Any]] = []
        self._retry: deque[tuple[str, dict[str, Any]]] = deque(maxlen=200)
        self._max_queue = max_queue
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._process = psutil.Process()
        self._process.cpu_percent()
        self._client = httpx.Client(
            base_url=endpoint.rstrip("/") + "/api/v1/ingest/",
            headers={"X-API-Key": api_key},
            timeout=5,
            transport=transport,
        )
        self._thread = threading.Thread(target=self._run, name="tracelens", daemon=True)
        if start:
            self._thread.start()
            atexit.register(self.close)

    # --- Recording. These run inside the application, so they only touch memory. ---

    def record_request(self, endpoint: str, duration_ms: float, error: bool) -> None:
        slot = int(time.time() // WINDOW * WINDOW)
        with self._lock:
            window = self._windows[(slot, endpoint)]
            window.count += 1
            window.errors += error
            window.total += duration_ms
            window.histogram[bisect.bisect_left(BOUNDS, duration_ms)] += 1

    def log(
        self,
        level: str,
        message: str,
        trace_id: str | None = None,
        ts: float | None = None,
        **attributes: Any,
    ) -> None:
        item = {
            "ts": _iso(ts or time.time()),
            "level": level,
            "message": message[:8000] or "-",
            "trace_id": trace_id,
            "attributes": attributes,
        }
        with self._lock:
            if len(self._logs) >= self._max_queue:
                self._logs.popleft()
                self.dropped += 1
            self._logs.append(item)

    def capture_logging(
        self, level: int = logging.INFO, logger: logging.Logger | None = None
    ) -> None:
        handler = _Handler(self)
        handler.setLevel(level)
        (logger or logging.getLogger()).addHandler(handler)

    def instrument(self, app: Any) -> None:
        """Add request metrics to a FastAPI or Starlette application."""
        app.add_middleware(_Middleware, lens=self)

    def deployment(
        self, version: str, commit: str | None = None, description: str | None = None
    ) -> None:
        self._queue(
            "deployments",
            {
                "version": version,
                "commit": commit,
                "description": description,
                "deployed_at": _iso(time.time()),
            },
        )

    # --- Sending ---

    def _queue(self, path: str, body: dict[str, Any]) -> None:
        # The batch ID is fixed here, so every retry carries the same one.
        with self._lock:
            self._retry.append((path, {**self.source, "batch_id": str(uuid.uuid4()), **body}))

    def _sample_resources(self, now: float) -> None:
        memory = self._process.memory_info().rss
        limit = self._memory_limit or psutil.virtual_memory().total
        self._resources.append(
            {
                "ts": _iso(now // WINDOW * WINDOW),
                "cpu_pct": min(100.0, self._process.cpu_percent() / (os.cpu_count() or 1)),
                "memory_pct": min(100.0, 100 * memory / limit),
            }
        )

    def flush(self, include_open_window: bool = False) -> None:
        now = time.time()
        with self._lock:
            logs, self._logs = list(self._logs), deque()
            ready = [k for k in self._windows if include_open_window or k[0] + WINDOW <= now]
            windows = [(k, self._windows.pop(k)) for k in ready]
        metrics, self._resources = self._resources, []
        metrics += [
            {
                "ts": _iso(slot),
                "endpoint": endpoint[:200],
                "request_count": w.count,
                "error_count": w.errors,
                "latency_sum_ms": w.total,
                "latency_histogram": w.histogram,
            }
            for (slot, endpoint), w in windows
        ]
        for path, items in (("logs", logs), ("metrics", metrics)):
            for i in range(0, len(items), 500):
                self._queue(path, {"items": items[i : i + 500]})
        self._send_queued()

    def _send_queued(self) -> None:
        while True:
            with self._lock:
                if not self._retry:
                    return
                path, body = self._retry[0]
            try:
                response = self._client.post(path, json=body)
            except httpx.HTTPError as exc:
                _internal.debug("send failed: %s", exc)
                return  # Kept for the next flush.
            if response.status_code == 429 or response.status_code >= 500:
                return
            if response.status_code >= 400:
                _internal.warning("TraceLens rejected a %s batch (%s)", path, response.status_code)
            with self._lock:
                if self._retry and self._retry[0][1] is body:
                    self._retry.popleft()

    def _run(self) -> None:
        next_flush = (time.time() // WINDOW + 1) * WINDOW + random.random()
        next_beat = 0.0
        while not self._stop.wait(0.5):
            now = time.time()
            try:
                if now >= next_beat:
                    next_beat = now + HEARTBEAT - 1
                    self._queue("heartbeats", {"status": "healthy", "depends_on": self.depends_on})
                    self._send_queued()
                if now >= next_flush:
                    self._sample_resources(now - WINDOW)
                    self.flush()
                    next_flush = (now // WINDOW + 1) * WINDOW + random.random()
            except Exception:  # Monitoring must never take the application down.
                _internal.exception("TraceLens background thread error")

    def close(self) -> None:
        if not self._stop.is_set():
            self._stop.set()
            if self._thread.is_alive():
                self._thread.join(timeout=2)
            self.flush(include_open_window=True)
            self._client.close()


class _Handler(logging.Handler):
    def __init__(self, lens: TraceLens) -> None:
        super().__init__()
        self.lens = lens

    def emit(self, record: logging.LogRecord) -> None:
        if record.name.startswith(("tracelens_sdk", "httpx", "httpcore")):
            return  # The SDK's own requests must not create more logs.
        try:
            extra = {
                k: v if isinstance(v, str | int | float | bool | None) else str(v)
                for k, v in vars(record).items()
                if k not in _RESERVED
            }
            trace_id = extra.pop("trace_id", None)
            if record.exc_info and record.exc_info[1]:
                extra["exception"] = repr(record.exc_info[1])[:1000]
            level = _LEVELS.get(record.levelno, "INFO")
            self.lens.log(level, record.getMessage(), trace_id, record.created, **extra)
        except Exception:
            self.handleError(record)


class _Middleware:
    def __init__(self, app: Any, lens: TraceLens) -> None:
        self.app, self.lens = app, lens

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started, status = time.perf_counter(), 500

        async def capture(message: Any) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, capture)
        finally:
            route = getattr(scope.get("route"), "path", None)
            if route and not route.startswith("/_"):  # Internal control routes are not traffic.
                self.lens.record_request(
                    f"{scope['method']} {route}",
                    (time.perf_counter() - started) * 1000,
                    status >= 500,
                )
