"""SIMULATION: steady, slightly noisy traffic against the sample shop's gateway."""

import asyncio
import math
import os
import random
import time
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI

GATEWAY = os.environ.get("GATEWAY_URL", "http://localhost:9101")
RATE = float(os.environ.get("SHOP_RPS", "14"))
state = {"boost": 1.0, "until": 0.0, "sent": 0, "skipped": 0}


async def one(client: httpx.AsyncClient) -> None:
    try:
        if random.random() < 0.6:
            await client.post("/checkout")
        else:
            await client.get("/products")
    except httpx.HTTPError:
        pass  # The shop reports its own failures.
    state["sent"] += 1


async def generate() -> None:
    tasks: set[asyncio.Task] = set()
    async with httpx.AsyncClient(
        base_url=GATEWAY, timeout=10, limits=httpx.Limits(max_connections=400)
    ) as client:
        while True:
            boost = state["boost"] if time.time() < state["until"] else 1.0
            rate = RATE * boost * (1 + 0.1 * math.sin(time.time() / 180))
            await asyncio.sleep(random.expovariate(rate))  # Poisson arrivals, like real users.
            if len(tasks) >= 400:
                state["skipped"] += 1
                continue
            task = asyncio.create_task(one(client))
            tasks.add(task)
            task.add_done_callback(tasks.discard)


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = asyncio.create_task(generate())
    yield
    task.cancel()


app = FastAPI(title="Sample shop: traffic", lifespan=lifespan)


@app.get("/_status")
async def status() -> dict:
    return state


@app.post("/_boost")
async def boost(factor: float = 3, seconds: float = 120) -> dict:
    state.update(boost=min(max(factor, 0.1), 5), until=time.time() + min(seconds, 1800))
    return state
