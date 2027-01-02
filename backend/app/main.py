from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.routing import APIRoute

from app.api import system
from app.api.v1 import auth, incidents, ingest, live, projects, telemetry
from app.core.config import get_settings
from app.core.database import session_scope
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging
from app.core.telemetry import instrument_api
from app.middleware.context import RequestContextMiddleware
from app.repositories.telemetry import TelemetryRepository


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings, today = get_settings(), datetime.now(UTC).date()
    with session_scope() as session:
        TelemetryRepository(session).ensure_partitions(
            today - timedelta(days=settings.log_retention_days), today + timedelta(days=3)
        )
    yield


def _operation_id(route: APIRoute) -> str:
    return route.name


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    docs = settings.environment in ("development", "test")
    app = FastAPI(
        title=f"{settings.app_name} API",
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/api/docs" if docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if docs else None,
        generate_unique_id_function=_operation_id,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )
    app.add_middleware(RequestContextMiddleware)
    install_error_handlers(app)
    v1 = APIRouter(prefix="/api/v1")
    for module in (auth, projects, telemetry, incidents, ingest, live):
        v1.include_router(module.router)
    app.include_router(v1)
    app.include_router(system.router)
    instrument_api(app)
    return app


app = create_app()
