import uuid
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Header, Response, status

from app.api.deps import SessionDep, UserDep, limit_auth
from app.core.config import get_settings
from app.schemas.identity import LoginIn, MeOut, RegisterIn, SessionOut, SignInOut
from app.services.auth import AuthService

router = APIRouter(prefix="/auth", tags=["Authentication"])
COOKIE = "tracelens_refresh"
RefreshCookie = Annotated[str | None, Cookie(alias=COOKIE)]
Agent = Annotated[str | None, Header(alias="User-Agent", include_in_schema=False)]


def _set_cookie(response: Response, token: str) -> None:
    """Scripts cannot read it, other sites cannot send it, and only /auth receives it."""
    settings = get_settings()
    response.set_cookie(
        COOKIE,
        token,
        max_age=settings.refresh_token_days * 86400,
        path="/api/v1/auth",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
    )


@router.post("/register", status_code=status.HTTP_201_CREATED, dependencies=[Depends(limit_auth)])
def register(
    data: RegisterIn, response: Response, session: SessionDep, agent: Agent = None
) -> SessionOut:
    out, token = AuthService(session, agent).register(data)
    _set_cookie(response, token)
    return out


@router.post("/login", dependencies=[Depends(limit_auth)])
def login(
    data: LoginIn, response: Response, session: SessionDep, agent: Agent = None
) -> SessionOut:
    out, token = AuthService(session, agent).login(data)
    _set_cookie(response, token)
    return out


@router.post("/refresh", dependencies=[Depends(limit_auth)])
def refresh(
    response: Response, session: SessionDep, token: RefreshCookie = None, agent: Agent = None
) -> SessionOut:
    out, new = AuthService(session, agent).refresh(token)
    _set_cookie(response, new)
    return out


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, session: SessionDep, token: RefreshCookie = None) -> None:
    AuthService(session).logout(token)
    response.delete_cookie(COOKIE, path="/api/v1/auth")


@router.get("/me")
def me(user: UserDep, session: SessionDep) -> MeOut:
    return AuthService(session).me(user)


@router.get("/sessions")
def list_sessions(
    user: UserDep, session: SessionDep, token: RefreshCookie = None
) -> list[SignInOut]:
    """Every browser that is signed in to your account."""
    return AuthService(session).sessions(user, token)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def end_session(user: UserDep, session_id: uuid.UUID, session: SessionDep) -> None:
    AuthService(session).end_session(user, session_id)
