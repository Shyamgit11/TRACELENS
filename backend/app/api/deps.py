"""Dependencies shared by the routes: session, current user, project access and time range."""

import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, Header, Path, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import AwareDatetime
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import AppError, Forbidden, NotFound, Unauthorized
from app.core.security import api_key_prefix, digest_matches, read_access_token
from app.middleware.rate_limit import check_rate
from app.models.identity import ApiKey, Role, User
from app.repositories.identity import IdentityRepository
from app.services.metrics import MetricsService, Scope

SessionDep = Annotated[Session, Depends(get_session)]
_bearer = HTTPBearer(auto_error=False)


def client_ip(request: Request) -> str:
    # uvicorn sets this from X-Forwarded-For only for proxies listed in FORWARDED_ALLOW_IPS.
    return request.client.host if request.client else "unknown"


def limit_auth(request: Request) -> None:
    check_rate(f"auth:{client_ip(request)}", get_settings().rate_limit_auth_per_minute)


def current_user(
    session: SessionDep,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    if credentials is None:
        raise Unauthorized("Sign in first")
    user_id = read_access_token(credentials.credentials)
    check_rate(f"user:{user_id}", get_settings().rate_limit_api_per_minute)
    user = IdentityRepository(session).user(user_id)
    if user is None or not user.is_active:
        raise Unauthorized("Sign in first")
    return user


UserDep = Annotated[User, Depends(current_user)]


def require(role: Role) -> Callable[..., uuid.UUID]:
    """Check membership and role, then hand the project ID to the route.

    Outsiders get 404, so the API does not confirm that a project exists.
    """

    def check(
        project_id: Annotated[uuid.UUID, Path()], user: UserDep, session: SessionDep
    ) -> uuid.UUID:
        member = IdentityRepository(session).membership(project_id, user.id)
        if member is None:
            raise NotFound("Project not found")
        if Role(member.role).rank < role.rank:
            raise Forbidden(f"This needs the {role.value} role")
        return project_id

    return check


ViewerDep = Annotated[uuid.UUID, Depends(require(Role.VIEWER))]
EngineerDep = Annotated[uuid.UUID, Depends(require(Role.ENGINEER))]
AdminDep = Annotated[uuid.UUID, Depends(require(Role.ADMIN))]


def ingest_project(
    session: SessionDep, x_api_key: Annotated[str | None, Header()] = None
) -> uuid.UUID:
    prefix = api_key_prefix(x_api_key or "")
    key: ApiKey | None = IdentityRepository(session).api_key_by_prefix(prefix) if prefix else None
    now = datetime.now(UTC)
    if (
        key is None
        or not digest_matches(x_api_key or "", key.key_hash)
        or key.revoked_at is not None
        or (key.expires_at and key.expires_at <= now)
    ):
        raise Unauthorized("The API key is missing, wrong, expired or revoked")
    check_rate(f"key:{key.id}", get_settings().rate_limit_ingest_per_minute)
    if key.last_used_at is None or now - key.last_used_at > timedelta(minutes=1):
        key.last_used_at = now
        session.commit()
    return key.project_id


IngestDep = Annotated[uuid.UUID, Depends(ingest_project)]


def time_range(
    project_id: ViewerDep,
    session: SessionDep,
    start: Annotated[AwareDatetime | None, Query(alias="from")] = None,
    end: Annotated[AwareDatetime | None, Query(alias="to")] = None,
    service_id: uuid.UUID | None = None,
    environment: Annotated[str | None, Query(max_length=40)] = None,
) -> Scope:
    """Defaults to the last 30 minutes."""
    end = end or datetime.now(UTC)
    start = start or end - timedelta(minutes=30)
    if start >= end:
        raise AppError("'from' must be before 'to'")
    if end - start > timedelta(days=31):
        raise AppError("The longest range is 31 days")
    ids = MetricsService(session, project_id).resolve(service_id, environment)
    return Scope(start, end, ids, environment)


ScopeDep = Annotated[Scope, Depends(time_range)]
