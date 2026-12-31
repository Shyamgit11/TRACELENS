"""Redis access: publish/subscribe, rate limits and short-lived tickets.

Nothing stored here is a source of truth, so publishing failures are logged and ignored.
"""

import json
import logging
import uuid
from functools import lru_cache

import redis

from app.core.config import get_settings

logger = logging.getLogger(__name__)


@lru_cache
def get_redis() -> redis.Redis:
    return redis.Redis.from_url(
        get_settings().redis_url, decode_responses=True, socket_timeout=2, socket_connect_timeout=2
    )


def channel(project_id: uuid.UUID | str) -> str:
    return f"project:{project_id}"


def publish(project_id: uuid.UUID, topic: str, throttle_ms: int = 0, **data: object) -> None:
    """Tell open browsers that something changed. The browser then refetches over REST."""
    client = get_redis()
    try:
        if throttle_ms and not client.set(
            f"throttle:{project_id}:{topic}", "1", nx=True, px=throttle_ms
        ):
            return
        client.publish(channel(project_id), json.dumps({"topic": topic, **data}, default=str))
    except redis.RedisError as exc:
        logger.warning("live update not published", extra={"topic": topic, "error": str(exc)})
