import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import Conflict, Forbidden, Unauthorized
from app.core.security import (
    create_access_token,
    digest,
    hash_password,
    new_secret,
    verify_password,
)
from app.models.identity import Project, ProjectMember, RefreshToken, Role, User
from app.repositories.identity import IdentityRepository
from app.schemas.identity import LoginIn, MeOut, ProjectOut, RegisterIn, SessionOut, UserOut


class AuthService:
    def __init__(self, session: Session):
        self.session = session
        self.repo = IdentityRepository(session)

    def register(self, data: RegisterIn) -> tuple[SessionOut, str]:
        if not get_settings().allow_registration:
            raise Forbidden("Registration is turned off on this server")
        user = User(email=data.email, name=data.name, password_hash=hash_password(data.password))
        project = Project(name=data.project_name)
        self.session.add_all([user, project])
        try:
            self.session.flush()
        except IntegrityError as exc:
            self.session.rollback()
            raise Conflict("An account with this email already exists") from exc
        self.session.add(
            ProjectMember(project_id=project.id, user_id=user.id, role=Role.ADMIN.value)
        )
        return self._start(user, uuid.uuid4())

    def login(self, data: LoginIn) -> tuple[SessionOut, str]:
        user = self.repo.user_by_email(data.email)
        if not verify_password(data.password, user.password_hash if user else None):
            raise Unauthorized("The email or password is wrong")
        if user is None or not user.is_active:
            raise Unauthorized("The email or password is wrong")
        return self._start(user, uuid.uuid4())

    def refresh(self, token: str | None) -> tuple[SessionOut, str]:
        now = datetime.now(UTC)
        stored = self.repo.refresh_token(digest(token)) if token else None
        if stored is None:
            raise Unauthorized("Sign in again")
        if stored.revoked_at is not None:
            # An old token was replayed: someone else may hold a copy, so end every session
            # that came from this sign-in.
            self.repo.revoke_family(stored.family_id, now)
            self.session.commit()
            raise Unauthorized("Sign in again")
        user = self.repo.user(stored.user_id)
        if stored.expires_at <= now or user is None or not user.is_active:
            raise Unauthorized("Sign in again")
        stored.revoked_at = now
        return self._start(user, stored.family_id)

    def logout(self, token: str | None) -> None:
        if token and (stored := self.repo.refresh_token(digest(token))):
            self.repo.revoke_family(stored.family_id, datetime.now(UTC))
            self.session.commit()

    def me(self, user: User) -> MeOut:
        return MeOut(
            user=UserOut.model_validate(user),
            projects=[
                ProjectOut(id=m.project_id, name=m.project.name, role=Role(m.role))
                for m in self.repo.memberships(user.id)
            ],
        )

    def _start(self, user: User, family_id: uuid.UUID) -> tuple[SessionOut, str]:
        settings, secret = get_settings(), new_secret()
        self.session.add(
            RefreshToken(
                user_id=user.id,
                family_id=family_id,
                token_hash=digest(secret),
                expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_days),
            )
        )
        self.session.commit()
        me = self.me(user)
        return SessionOut(
            access_token=create_access_token(user.id),
            expires_in=settings.access_token_minutes * 60,
            user=me.user,
            projects=me.projects,
        ), secret
