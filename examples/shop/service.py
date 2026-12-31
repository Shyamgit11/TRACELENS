"""A small online shop made of four services that really call each other over HTTP.

    gateway -> orders -> payments
                      -> inventory

SIMULATION: this is demonstration software. Its telemetry is sent with simulated=true, and its
failures are switched on through /_failure, which simulate.py controls.
"""

import asyncio
import logging
import mmap
import os
import random
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from tracelens_sdk import TraceLens

NAME = os.environ["SERVICE_NAME"]
DEPENDS = {"gateway": ["orders"], "orders": ["payments", "inventory"]}.get(NAME, [])
URLS = {
    n: os.environ.get(f"{n.upper()}_URL", f"http://localhost:{p}")
    for n, p in {"orders": 9102, "payments": 9103, "inventory": 9104}.items()
}
CONTROL_TOKEN = os.environ.get("SHOP_CONTROL_TOKEN", "local-demo-only")
FAILURES = ("latency", "errors", "database", "memory")

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger(NAME)


def api_key() -> str:
    if path := os.environ.get("TRACELENS_API_KEY_FILE"):
        return Path(path).read_text().strip()
    return os.environ["TRACELENS_API_KEY"]


lens = TraceLens(
    endpoint=os.environ.get("TRACELENS_ENDPOINT", "http://localhost:8000"),
    api_key=api_key(),
    service=NAME,
    environment="demo",
    depends_on=DEPENDS,
    simulated=True,
    memory_limit_mb=256,
)
lens.capture_logging()


class DatabaseError(Exception):
    pass


class Failure(BaseModel):
    kind: str = Field(pattern="^(" + "|".join(FAILURES) + ")$")
    seconds: float = Field(120, gt=0, le=1800)
    intensity: float = Field(1.0, gt=0, le=3)


active: dict[str, tuple[float, float]] = {}  # kind -> (ends at, intensity)
ballast: list[mmap.mmap] = []


def failing(kind: str) -> float:
    ends, intensity = active.get(kind, (0.0, 0.0))
    return intensity if time.time() < ends else 0.0


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.http = httpx.AsyncClient(timeout=6)
    lens.deployment(os.environ.get("SERVICE_VERSION", "1.4.0"), description="Service started")
    task = asyncio.create_task(leak())
    yield
    task.cancel()
    await app.state.http.aclose()


async def leak() -> None:
    """The memory failure really allocates memory, and releases it when it ends."""
    while True:
        if intensity := failing("memory"):
            if len(ballast) < 100 * intensity:
                # Mapped directly, because Python would keep freed memory instead of returning it.
                size = 4 * 1024 * 1024 if len(ballast) < 40 else 4096  # 160 MB at most.
                block = mmap.mmap(-1, size)
                block.write(b"x" * size)
                ballast.append(block)
                if len(ballast) % 10 == 0:
                    log.warning(
                        "Memory usage is growing: cart cache holds %d entries", len(ballast) * 4096
                    )
        elif ballast:
            for block in ballast:
                block.close()
            ballast.clear()
            log.info("Cart cache cleared")
        await asyncio.sleep(1)


app = FastAPI(title=f"Sample shop: {NAME}", lifespan=lifespan)
lens.instrument(app)


async def query(table: str, typical_ms: float) -> None:
    """Stands in for a database call."""
    if (intensity := failing("database")) and random.random() < 0.7 * intensity:
        await asyncio.sleep(random.uniform(0.2, 0.6))
        pool = random.randint(18, 20)
        raise DatabaseError(
            f'connection to server at "10.0.4.12", port 5432 failed: Connection refused '
            f"(table {table}, pool {pool}/20 in use)"
        )
    delay = random.lognormvariate(0, 0.35) * typical_ms
    if intensity := failing("latency"):
        delay += random.uniform(500, 1400) * intensity
        if random.random() < 0.15:
            log.warning("Slow query on %s took %d ms", table, delay)
    await asyncio.sleep(delay / 1000)
    if random.random() < 0.7 * 0.3 * failing("errors"):
        raise RuntimeError(f"Unexpected state while reading {table}: field 'currency' is missing")


async def call(service: str, path: str, trace: str, **body: object) -> dict:
    try:
        response = await app.state.http.post(
            URLS[service] + path, json=body, headers={"X-Trace-Id": trace}
        )
    except httpx.TimeoutException as exc:
        log.error("Call to %s timed out after 6 s", service, extra={"trace_id": trace})
        raise HTTPException(504, f"{service} timed out") from exc
    except httpx.HTTPError as exc:
        log.error("Call to %s failed: %s", service, type(exc).__name__, extra={"trace_id": trace})
        raise HTTPException(502, f"{service} is unavailable") from exc
    if response.status_code >= 500:
        log.error(
            "Call to %s returned %d",
            service,
            response.status_code,
            extra={"trace_id": trace, "path": path},
        )
        raise HTTPException(502, f"{service} failed")
    return response.json()


@app.exception_handler(DatabaseError)
async def database_error(request: Request, exc: DatabaseError) -> JSONResponse:
    log.error(
        "Database connection failed: %s", exc, extra={"trace_id": request.headers.get("x-trace-id")}
    )
    return JSONResponse({"detail": "database unavailable"}, 503)


@app.exception_handler(RuntimeError)
async def runtime_error(request: Request, exc: RuntimeError) -> JSONResponse:
    log.error("Unhandled exception: %s", exc, extra={"trace_id": request.headers.get("x-trace-id")})
    return JSONResponse({"detail": "internal error"}, 500)


@app.get("/_status")
async def status() -> dict:
    return {"service": NAME, "failures": [k for k in FAILURES if failing(k)]}


@app.post("/_failure")
async def start_failure(data: Failure, x_control_token: str = Header()) -> dict:
    if x_control_token != CONTROL_TOKEN:
        raise HTTPException(403, "wrong control token")
    active[data.kind] = (time.time() + data.seconds, data.intensity)
    return {"service": NAME, "started": data.kind, "seconds": data.seconds}


@app.delete("/_failure")
async def stop_failures(x_control_token: str = Header()) -> dict:
    if x_control_token != CONTROL_TOKEN:
        raise HTTPException(403, "wrong control token")
    active.clear()
    return {"service": NAME, "failures": []}


if NAME == "gateway":

    @app.post("/checkout")
    async def checkout() -> dict:
        trace = uuid.uuid4().hex
        order = await call("orders", "/orders", trace, items=random.randint(1, 5))
        if random.random() < 0.05:
            log.info("Checkout %s completed", order["order_id"], extra={"trace_id": trace})
        return order

    @app.get("/products")
    async def products() -> dict:
        await asyncio.sleep(random.lognormvariate(0, 0.3) * 0.012)
        return {"products": 24}

elif NAME == "orders":

    @app.post("/orders")
    async def create_order(request: Request) -> dict:
        trace = request.headers.get("x-trace-id", "")
        await query("orders", 12)
        order_id = random.randint(10_000, 99_999)
        await call("inventory", "/reservations", trace, order_id=order_id)
        await call("payments", "/charges", trace, order_id=order_id)
        if random.random() < 0.1:
            log.info("Order %d created", order_id, extra={"trace_id": trace})
        return {"order_id": order_id}

elif NAME == "payments":

    @app.post("/charges")
    async def charge(request: Request) -> dict:
        await query("charges", 35)
        if random.random() < 0.004:
            log.warning("Card declined for order %d", random.randint(10_000, 99_999))
        return {"status": "paid"}

elif NAME == "inventory":

    @app.post("/reservations")
    async def reserve() -> dict:
        await query("stock", 9)
        if random.random() < 0.01:
            log.info("Stock level refreshed for %d products", random.randint(3, 40))
        return {"status": "reserved"}
