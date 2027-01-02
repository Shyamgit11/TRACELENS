from typing import Annotated, Any, Literal

from pydantic import EmailStr, Field, StringConstraints

from app.models.identity import Role
from app.schemas.common import AwareDatetime, In, Name, Out, UserRef, datetime, uuid

Password = Annotated[str, StringConstraints(min_length=10, max_length=128, strip_whitespace=False)]


class RegisterIn(In):
    email: EmailStr
    name: Name
    password: Password
    project_name: Name = "My project"


class LoginIn(In):
    email: EmailStr
    password: Annotated[str, StringConstraints(max_length=128, strip_whitespace=False)]


class ProjectOut(Out):
    id: uuid.UUID
    name: str
    role: Role


class UserOut(Out):
    id: uuid.UUID
    email: EmailStr
    name: str


class MeOut(Out):
    user: UserOut
    projects: list[ProjectOut]


class SessionOut(MeOut):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105
    expires_in: int


class SignInOut(Out):
    """One signed-in browser. The ID names the sign-in and is not a credential."""

    id: uuid.UUID
    user_agent: str | None
    signed_in_at: datetime
    last_used_at: datetime
    current: bool


class AuditOut(Out):
    id: uuid.UUID
    action: str
    target: str
    data: dict[str, Any]
    actor: UserRef | None
    request_id: str | None
    created_at: datetime


class ProjectIn(In):
    name: Name


class MemberIn(In):
    email: EmailStr
    role: Role


class MemberPatch(In):
    role: Role


class MemberOut(Out):
    user: UserOut
    role: Role


class ApiKeyIn(In):
    name: Name
    expires_at: AwareDatetime | None = None


class ApiKeyOut(Out):
    id: uuid.UUID
    name: str
    prefix: str
    created_at: datetime
    expires_at: datetime | None
    revoked_at: datetime | None
    last_used_at: datetime | None


class ApiKeyCreated(ApiKeyOut):
    key: str = Field(description="Shown once. It cannot be retrieved again.")
