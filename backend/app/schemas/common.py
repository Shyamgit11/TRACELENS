import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, StringConstraints


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def _printable(value: str) -> str:
    if any(ord(c) < 32 for c in value):
        raise ValueError("control characters are not allowed")
    return value


Name = Annotated[
    str,
    StringConstraints(min_length=1, max_length=100, strip_whitespace=True),
    AfterValidator(_printable),
]


class UserRef(Out):
    id: uuid.UUID
    name: str


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None = None


__all__ = ["AwareDatetime", "In", "Name", "Out", "Page", "UserRef", "datetime", "uuid"]
