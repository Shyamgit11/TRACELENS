from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Response, status

from app.api.deps import SessionDep, UserDep, limit_auth
from app.core.config import get_settings
from app.schemas.identity import LoginIn, MeOut, RegisterIn, SessionOut
from app.services.auth import AuthService

router = APIRouter(prefix="/auth", tags=["Authentication"])
COOKIE = "tracelens_refresh"
RefreshCookie = Annotated[str | None, Cookie(alias=COOKIE)]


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
def register(data: RegisterIn, response: Response, session: SessionDep) -> SessionOut:
    out, token = AuthService(session).register(data)
    _set_cookie(response, token)
    return out


@router.post("/login", dependencies=[Depends(limit_auth)])
def login(data: LoginIn, response: Response, session: SessionDep) -> SessionOut:
    out, token = AuthService(session).login(data)
    _set_cookie(response, token)
    return out


@router.post("/refresh", dependencies=[Depends(limit_auth)])
def refresh(response: Response, session: SessionDep, token: RefreshCookie = None) -> SessionOut:
    out, new = AuthService(session).refresh(token)
    _set_cookie(response, new)
    return out


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, session: SessionDep, token: RefreshCookie = None) -> None:
    AuthService(session).logout(token)
    response.delete_cookie(COOKIE, path="/api/v1/auth")


@router.get("/me")
def me(user: UserDep, session: SessionDep) -> MeOut:
    return AuthService(session).me(user)
