import uuid
from datetime import datetime

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, joinedload

from app.models.identity import ApiKey, AuditEvent, Project, ProjectMember, RefreshToken, Role, User


class IdentityRepository:
    def __init__(self, session: Session):
        self.session = session

    def user_by_email(self, email: str) -> User | None:
        return self.session.scalar(select(User).where(func.lower(User.email) == email.lower()))

    def user(self, user_id: uuid.UUID) -> User | None:
        return self.session.get(User, user_id)

    def memberships(self, user_id: uuid.UUID) -> list[ProjectMember]:
        return list(
            self.session.scalars(
                select(ProjectMember)
                .where(ProjectMember.user_id == user_id)
                .options(joinedload(ProjectMember.project))
                .order_by(ProjectMember.created_at)
            )
        )

    def membership(self, project_id: uuid.UUID, user_id: uuid.UUID) -> ProjectMember | None:
        return self.session.get(ProjectMember, (project_id, user_id))

    def members(self, project_id: uuid.UUID) -> list[ProjectMember]:
        return list(
            self.session.scalars(
                select(ProjectMember)
                .where(ProjectMember.project_id == project_id)
                .options(joinedload(ProjectMember.user))
                .order_by(ProjectMember.created_at)
            )
        )

    def lock_project(self, project_id: uuid.UUID) -> Project:
        return self.session.execute(
            select(Project).where(Project.id == project_id).with_for_update()
        ).scalar_one()

    def owner_count(self, project_id: uuid.UUID) -> int:
        return (
            self.session.scalar(
                select(func.count())
                .select_from(ProjectMember)
                .where(
                    ProjectMember.project_id == project_id, ProjectMember.role == Role.OWNER.value
                )
            )
            or 0
        )

    def refresh_token(self, token_hash: str) -> RefreshToken | None:
        return self.session.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update()
        )

    def revoke_family(self, family_id: uuid.UUID, now: datetime) -> None:
        self.session.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )

    def sessions(self, user_id: uuid.UUID, now: datetime) -> list[tuple[RefreshToken, datetime]]:
        """The live token of every sign-in, with the time of that sign-in."""
        started = (
            select(RefreshToken.family_id, func.min(RefreshToken.created_at).label("at"))
            .where(RefreshToken.user_id == user_id)
            .group_by(RefreshToken.family_id)
            .subquery()
        )
        rows = self.session.execute(
            select(RefreshToken, started.c.at)
            .join(started, started.c.family_id == RefreshToken.family_id)
            .where(
                RefreshToken.user_id == user_id,
                RefreshToken.revoked_at.is_(None),
                RefreshToken.expires_at > now,
            )
            .order_by(RefreshToken.created_at.desc())
        )
        return [(token, at) for token, at in rows]

    def audit_events(self, project_id: uuid.UUID, limit: int) -> list[AuditEvent]:
        return list(
            self.session.scalars(
                select(AuditEvent)
                .where(AuditEvent.project_id == project_id)
                .options(joinedload(AuditEvent.actor))
                .order_by(AuditEvent.created_at.desc())
                .limit(limit)
            )
        )

    def purge_tokens(self, before: datetime) -> None:
        self.session.execute(delete(RefreshToken).where(RefreshToken.expires_at < before))

    def api_keys(self, project_id: uuid.UUID) -> list[ApiKey]:
        return list(
            self.session.scalars(
                select(ApiKey)
                .where(ApiKey.project_id == project_id)
                .order_by(ApiKey.created_at.desc())
            )
        )

    def api_key(self, project_id: uuid.UUID, key_id: uuid.UUID) -> ApiKey | None:
        return self.session.scalar(
            select(ApiKey).where(ApiKey.project_id == project_id, ApiKey.id == key_id)
        )

    def api_key_by_prefix(self, prefix: str) -> ApiKey | None:
        return self.session.scalar(select(ApiKey).where(ApiKey.prefix == prefix))
