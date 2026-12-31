from fastapi import APIRouter, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy import text

from app.api.deps import SessionDep
from app.core.errors import error_response
from app.core.redis import get_redis

router = APIRouter(tags=["System"])


@router.get("/health/live")
def live() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/health/ready", response_model=None)
def ready(session: SessionDep) -> dict[str, str] | Response:
    try:
        session.execute(text("SELECT 1 FROM alembic_version"))
        get_redis().ping()
    except Exception as exc:  # Any failure means "do not send traffic here".
        return error_response(
            503, "not_ready", f"A dependency is unavailable ({type(exc).__name__})"
        )
    return {"status": "ok"}


@router.get("/metrics", include_in_schema=False)
def metrics() -> Response:
    """For Prometheus on the internal network. The bundled nginx does not expose it."""
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
