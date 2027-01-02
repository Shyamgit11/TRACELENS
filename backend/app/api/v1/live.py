"""Live updates. The socket carries change notices; the browser refetches data over REST, so
authorisation and filtering live in one place."""

import asyncio
import contextlib
from collections import Counter

import redis.asyncio as aioredis
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from app.api.deps import ViewerDep
from app.core.config import get_settings
from app.core.redis import channel, get_redis
from app.core.security import digest, new_secret
from app.core.telemetry import LIVE_CONNECTIONS

router = APIRouter(tags=["Live updates"])
TICKET_SECONDS = 30
# The browser treats a silent socket as broken, so a quiet project still sends something.
PING_SECONDS = 20
# Then the browser asks for a new ticket, which checks again that the person is still a member.
MAX_AGE_SECONDS = 30 * 60
_open: Counter[str] = Counter()


class TicketOut(BaseModel):
    ticket: str
    expires_in: int = TICKET_SECONDS


@router.post("/projects/{project_id}/live-ticket")
def create_ticket(project_id: ViewerDep) -> TicketOut:
    """Browsers cannot send headers on a WebSocket. A single-use ticket keeps the access token
    out of the URL and out of access logs."""
    ticket = new_secret()
    get_redis().set(f"ticket:{digest(ticket)}", str(project_id), ex=TICKET_SECONDS)
    return TicketOut(ticket=ticket)


@router.websocket("/live")
async def live(socket: WebSocket, ticket: str = "") -> None:
    client = aioredis.from_url(get_settings().redis_url, decode_responses=True)
    counted: str | None = None
    try:
        found = await client.getdel(f"ticket:{digest(ticket)}")
        project_id = str(found)
        if found is None:
            await socket.close(code=4401, reason="The ticket is invalid or was already used")
            return
        if _open[project_id] >= get_settings().max_live_connections:
            await socket.close(code=4429, reason="Too many live connections for this project")
            return
        await socket.accept()
        _open[project_id] += 1
        LIVE_CONNECTIONS.inc()
        counted = project_id
        async with client.pubsub() as pubsub:
            await pubsub.subscribe(channel(project_id))
            await socket.send_text('{"topic":"ready"}')

            async def forward() -> None:
                async for message in pubsub.listen():
                    if message["type"] == "message":
                        await socket.send_text(message["data"])

            async def watch() -> None:
                while True:
                    await socket.receive_text()  # Raises when the browser leaves.

            async def ping() -> None:
                while True:
                    await asyncio.sleep(PING_SECONDS)
                    await socket.send_text('{"topic":"ping"}')

            tasks = [asyncio.create_task(job()) for job in (forward, watch, ping)]
            _, pending = await asyncio.wait(
                tasks, return_when=asyncio.FIRST_COMPLETED, timeout=MAX_AGE_SECONDS
            )
            for task in pending:
                task.cancel()
            for task in tasks:
                with contextlib.suppress(
                    asyncio.CancelledError, WebSocketDisconnect, RuntimeError, aioredis.RedisError
                ):
                    await task
            with contextlib.suppress(RuntimeError):  # Already closed by the browser.
                await socket.close(code=1012)
    except aioredis.RedisError:
        with contextlib.suppress(RuntimeError):
            await socket.close(code=1013, reason="Live updates are unavailable")
    finally:
        if counted:
            _open[counted] -= 1
            LIVE_CONNECTIONS.dec()
        await client.aclose()
