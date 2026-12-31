"""Token buckets in Redis, updated atomically by a small Lua script."""

import logging
import math

import redis

from app.core.errors import RateLimited
from app.core.redis import get_redis

logger = logging.getLogger(__name__)

_SCRIPT = """
local now = redis.call('TIME'); now = now[1] + now[2] / 1e6
local rate, burst = tonumber(ARGV[1]) / 60, tonumber(ARGV[1])
local state = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local elapsed = now - (tonumber(state[2]) or now)
local tokens = math.min(burst, (tonumber(state[1]) or burst) + elapsed * rate)
local allowed = tokens >= 1
if allowed then tokens = tokens - 1 end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'at', now)
redis.call('EXPIRE', KEYS[1], 120)
if allowed then return '0' end
return tostring((1 - tokens) / rate)
"""


def check_rate(key: str, per_minute: int) -> None:
    """Raise 429 when the bucket is empty.

    If Redis is down, requests are allowed: losing telemetry would be worse than losing the limit.
    """
    try:
        wait = float(get_redis().eval(_SCRIPT, 1, f"rate:{key}", per_minute))
    except redis.RedisError as exc:
        logger.warning("rate limiter unavailable", extra={"error": str(exc)})
        return
    if wait > 0:
        raise RateLimited("Too many requests", headers={"Retry-After": str(math.ceil(wait))})
