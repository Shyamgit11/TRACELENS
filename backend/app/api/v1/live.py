"""Live updates. The socket carries change notices; the browser refetches data over REST, so
authorisation and filtering live in one place."""

import asyncio
import contextlib

import redis.asyncio as aioredis
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from app.api.deps import ViewerDep
from app.core.config import get_settings
from app.core.redis import channel, get_redis
from app.core.security import digest, new_secret

router = APIRouter(tags=["Live updates"])
TICKET_SECONDS = 30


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
    try:
        project_id = await client.getdel(f"ticket:{digest(ticket)}")
        if project_id is None:
            await socket.close(code=4401, reason="The ticket is invalid or was already used")
            return
        await socket.accept()
        async with client.pubsub() as pubsub:
            await pubsub.subscribe(channel(str(project_id)))
            await socket.send_text('{"topic":"ready"}')

            async def forward() -> None:
                async for message in pubsub.listen():
                    if message["type"] == "message":
                        await socket.send_text(message["data"])

            async def watch() -> None:
                while True:
                    await socket.receive_text()  # Raises when the browser leaves.

            tasks = [asyncio.create_task(forward()), asyncio.create_task(watch())]
            _, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            for task in tasks:
                with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
                    await task
    finally:
        await client.aclose()
