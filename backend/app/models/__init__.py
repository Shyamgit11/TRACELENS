from app.models import identity, incident, telemetry  # noqa: F401  Registers every table.
from app.models.base import Base

__all__ = ["Base"]
