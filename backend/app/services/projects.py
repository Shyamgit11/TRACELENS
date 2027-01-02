import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.core.errors import AppError, Conflict, Forbidden, NotFound
from app.core.logging import request_id_var
from app.core.security import new_api_key
from app.models.identity import ApiKey, AuditEvent, Project, ProjectMember, Role, User
from app.repositories.identity import IdentityRepository
from app.schemas.identity import ApiKeyCreated, ApiKeyIn, ApiKeyOut, MemberIn, ProjectOut

# A rotated key keeps working this long, so services can be switched without losing telemetry.
ROTATION_GRACE = timedelta(hours=24)


class ProjectService:
    def __init__(self, session: Session):
        self.session = session
        self.repo = IdentityRepository(session)

    def _audit(
        self, project_id: uuid.UUID, actor: User, action: str, target: str, **data: Any
    ) -> None:
        self.session.add(
            AuditEvent(
                project_id=project_id,
                actor_id=actor.id,
                action=action,
                target=target,
                data=data,
                request_id=request_id_var.get(),
            )
        )

    def create(self, name: str, user: User) -> ProjectOut:
        project = Project(name=name)
        self.session.add(project)
        self.session.flush()
        self.session.add(
            ProjectMember(project_id=project.id, user_id=user.id, role=Role.OWNER.value)
        )
        self._audit(project.id, user, "project.created", name)
        self.session.commit()
        return ProjectOut(id=project.id, name=project.name, role=Role.OWNER)

    def add_member(self, project_id: uuid.UUID, data: MemberIn, actor: User) -> ProjectMember:
        self._check_ownership(project_id, actor, data.role)
        user = self.repo.user_by_email(data.email)
        if user is None:
            raise NotFound("No account uses this email. Ask them to register first.")
        if self.repo.membership(project_id, user.id):
            raise Conflict("This person is already a member")
        member = ProjectMember(project_id=project_id, user_id=user.id, role=data.role.value)
        self.session.add(member)
        self._audit(project_id, actor, "member.added", user.email, role=data.role.value)
        self.session.commit()
        return member

    def _member(self, project_id: uuid.UUID, user_id: uuid.UUID) -> ProjectMember:
        self.repo.lock_project(project_id)  # Two admins cannot demote each other at once.
        member = self.repo.membership(project_id, user_id)
        if member is None:
            raise NotFound("Member not found")
        return member

    def _check_ownership(self, project_id: uuid.UUID, actor: User, *roles: Role) -> None:
        """Admins manage everyone except owners. Otherwise an admin could take a project over."""
        if Role.OWNER not in roles:
            return
        membership = self.repo.membership(project_id, actor.id)
        if membership is None or membership.role != Role.OWNER.value:
            raise Forbidden("Only an owner can add, change or remove an owner")

    def _keep_an_owner(self, member: ProjectMember) -> None:
        if member.role == Role.OWNER.value and self.repo.owner_count(member.project_id) == 1:
            raise AppError("A project needs at least one owner")

    def change_role(
        self, project_id: uuid.UUID, user_id: uuid.UUID, role: Role, actor: User
    ) -> ProjectMember:
        member = self._member(project_id, user_id)
        before = Role(member.role)
        self._check_ownership(project_id, actor, before, role)
        if role is not Role.OWNER:
            self._keep_an_owner(member)
        member.role = role.value
        self._audit(
            project_id,
            actor,
            "member.role_changed",
            member.user.email,
            before=before.value,
            after=role.value,
        )
        self.session.commit()
        return member

    def remove_member(self, project_id: uuid.UUID, user_id: uuid.UUID, actor: User) -> None:
        member = self._member(project_id, user_id)
        self._check_ownership(project_id, actor, Role(member.role))
        self._keep_an_owner(member)
        self._audit(project_id, actor, "member.removed", member.user.email, role=member.role)
        self.session.delete(member)
        self.session.commit()

    def create_key(self, project_id: uuid.UUID, data: ApiKeyIn, actor: User) -> ApiKeyCreated:
        if data.expires_at and data.expires_at <= datetime.now(UTC):
            raise AppError("The expiry date must be in the future")
        key, full = self._new_key(project_id, data.name, data.expires_at)
        self._audit(project_id, actor, "api_key.created", data.name, prefix=key.prefix)
        return self._reveal(key, full)

    def rotate_key(self, project_id: uuid.UUID, key_id: uuid.UUID, actor: User) -> ApiKeyCreated:
        """Issue a replacement with the same lifetime. The old key expires after a day."""
        old = self._key(project_id, key_id)
        now = datetime.now(UTC)
        if old.revoked_at or (old.expires_at and old.expires_at <= now):
            raise AppError("This key no longer works. Create a new one instead.")
        expires = now + (old.expires_at - old.created_at) if old.expires_at else None
        key, full = self._new_key(project_id, old.name, expires)
        old.expires_at = min(old.expires_at or now + ROTATION_GRACE, now + ROTATION_GRACE)
        self._audit(
            project_id, actor, "api_key.rotated", old.name, old=old.prefix, prefix=key.prefix
        )
        return self._reveal(key, full)

    def revoke_key(self, project_id: uuid.UUID, key_id: uuid.UUID, actor: User) -> None:
        key = self._key(project_id, key_id)
        if key.revoked_at is None:
            key.revoked_at = datetime.now(UTC)
            self._audit(project_id, actor, "api_key.revoked", key.name, prefix=key.prefix)
        self.session.commit()

    def _key(self, project_id: uuid.UUID, key_id: uuid.UUID) -> ApiKey:
        key = self.repo.api_key(project_id, key_id)
        if key is None:
            raise NotFound("API key not found")
        return key

    def _new_key(
        self, project_id: uuid.UUID, name: str, expires: datetime | None
    ) -> tuple[ApiKey, str]:
        full, prefix, key_hash = new_api_key()
        key = ApiKey(
            project_id=project_id, name=name, prefix=prefix, key_hash=key_hash, expires_at=expires
        )
        self.session.add(key)
        return key, full

    def _reveal(self, key: ApiKey, full: str) -> ApiKeyCreated:
        self.session.commit()
        self.session.refresh(key)
        return ApiKeyCreated(**ApiKeyOut.model_validate(key).model_dump(), key=full)
