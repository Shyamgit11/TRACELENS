import uuid
from datetime import UTC, datetime

from sqlalchemy.orm import Session

from app.core.errors import AppError, Conflict, NotFound
from app.core.security import new_api_key
from app.models.identity import ApiKey, Project, ProjectMember, Role, User
from app.repositories.identity import IdentityRepository
from app.schemas.identity import ApiKeyCreated, ApiKeyIn, ApiKeyOut, MemberIn, ProjectOut


class ProjectService:
    def __init__(self, session: Session):
        self.session = session
        self.repo = IdentityRepository(session)

    def create(self, name: str, user: User) -> ProjectOut:
        project = Project(name=name)
        self.session.add(project)
        self.session.flush()
        self.session.add(
            ProjectMember(project_id=project.id, user_id=user.id, role=Role.ADMIN.value)
        )
        self.session.commit()
        return ProjectOut(id=project.id, name=project.name, role=Role.ADMIN)

    def add_member(self, project_id: uuid.UUID, data: MemberIn) -> ProjectMember:
        user = self.repo.user_by_email(data.email)
        if user is None:
            raise NotFound("No account uses this email. Ask them to register first.")
        if self.repo.membership(project_id, user.id):
            raise Conflict("This person is already a member")
        member = ProjectMember(project_id=project_id, user_id=user.id, role=data.role.value)
        self.session.add(member)
        self.session.commit()
        return member

    def _member(self, project_id: uuid.UUID, user_id: uuid.UUID) -> ProjectMember:
        self.repo.lock_project(project_id)  # Two admins cannot demote each other at once.
        member = self.repo.membership(project_id, user_id)
        if member is None:
            raise NotFound("Member not found")
        return member

    def _keep_an_admin(self, member: ProjectMember) -> None:
        if member.role == Role.ADMIN.value and self.repo.admin_count(member.project_id) == 1:
            raise AppError("A project needs at least one admin")

    def change_role(self, project_id: uuid.UUID, user_id: uuid.UUID, role: Role) -> ProjectMember:
        member = self._member(project_id, user_id)
        if role is not Role.ADMIN:
            self._keep_an_admin(member)
        member.role = role.value
        self.session.commit()
        return member

    def remove_member(self, project_id: uuid.UUID, user_id: uuid.UUID) -> None:
        member = self._member(project_id, user_id)
        self._keep_an_admin(member)
        self.session.delete(member)
        self.session.commit()

    def create_key(self, project_id: uuid.UUID, data: ApiKeyIn) -> ApiKeyCreated:
        if data.expires_at and data.expires_at <= datetime.now(UTC):
            raise AppError("The expiry date must be in the future")
        full, prefix, key_hash = new_api_key()
        key = ApiKey(
            project_id=project_id,
            name=data.name,
            prefix=prefix,
            key_hash=key_hash,
            expires_at=data.expires_at,
        )
        self.session.add(key)
        self.session.commit()
        self.session.refresh(key)
        return ApiKeyCreated(**ApiKeyOut.model_validate(key).model_dump(), key=full)

    def revoke_key(self, project_id: uuid.UUID, key_id: uuid.UUID) -> None:
        key = self.repo.api_key(project_id, key_id)
        if key is None:
            raise NotFound("API key not found")
        key.revoked_at = key.revoked_at or datetime.now(UTC)
        self.session.commit()
