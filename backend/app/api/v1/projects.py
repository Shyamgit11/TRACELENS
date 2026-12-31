import uuid

from fastapi import APIRouter, status

from app.api.deps import AdminDep, SessionDep, UserDep, ViewerDep
from app.repositories.identity import IdentityRepository
from app.schemas.identity import (
    ApiKeyCreated,
    ApiKeyIn,
    ApiKeyOut,
    MemberIn,
    MemberOut,
    MemberPatch,
    ProjectIn,
    ProjectOut,
)
from app.services.auth import AuthService
from app.services.projects import ProjectService

router = APIRouter(prefix="/projects", tags=["Projects"])


@router.get("")
def list_projects(user: UserDep, session: SessionDep) -> list[ProjectOut]:
    return AuthService(session).me(user).projects


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(data: ProjectIn, user: UserDep, session: SessionDep) -> ProjectOut:
    return ProjectService(session).create(data.name, user)


@router.get("/{project_id}/members")
def list_members(project_id: ViewerDep, session: SessionDep) -> list[MemberOut]:
    return [MemberOut.model_validate(m) for m in IdentityRepository(session).members(project_id)]


@router.post("/{project_id}/members", status_code=status.HTTP_201_CREATED)
def add_member(project_id: AdminDep, data: MemberIn, session: SessionDep) -> MemberOut:
    return MemberOut.model_validate(ProjectService(session).add_member(project_id, data))


@router.patch("/{project_id}/members/{user_id}")
def change_role(
    project_id: AdminDep, user_id: uuid.UUID, data: MemberPatch, session: SessionDep
) -> MemberOut:
    return MemberOut.model_validate(
        ProjectService(session).change_role(project_id, user_id, data.role)
    )


@router.delete("/{project_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(project_id: AdminDep, user_id: uuid.UUID, session: SessionDep) -> None:
    ProjectService(session).remove_member(project_id, user_id)


@router.get("/{project_id}/api-keys")
def list_keys(project_id: AdminDep, session: SessionDep) -> list[ApiKeyOut]:
    return [ApiKeyOut.model_validate(k) for k in IdentityRepository(session).api_keys(project_id)]


@router.post("/{project_id}/api-keys", status_code=status.HTTP_201_CREATED)
def create_key(project_id: AdminDep, data: ApiKeyIn, session: SessionDep) -> ApiKeyCreated:
    return ProjectService(session).create_key(project_id, data)


@router.delete("/{project_id}/api-keys/{key_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_key(project_id: AdminDep, key_id: uuid.UUID, session: SessionDep) -> None:
    ProjectService(session).revoke_key(project_id, key_id)
