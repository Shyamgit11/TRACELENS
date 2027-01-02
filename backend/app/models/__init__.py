from app.models import identity, incident, operations, telemetry  # noqa: F401  Registers every table.
from app.models.base import Base

__all__ = ["Base"]
