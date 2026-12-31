import uuid
from collections.abc import Iterable

from app.models.telemetry import ServiceLink


def connected_services(service_id: uuid.UUID, links: Iterable[ServiceLink]) -> set[uuid.UUID]:
    """The service plus everything reachable through dependencies in either direction."""
    neighbours: dict[uuid.UUID, set[uuid.UUID]] = {}
    for link in links:
        neighbours.setdefault(link.caller_id, set()).add(link.callee_id)
        neighbours.setdefault(link.callee_id, set()).add(link.caller_id)
    seen, queue = {service_id}, [service_id]
    while queue:
        for other in neighbours.get(queue.pop(), ()):
            if other not in seen:
                seen.add(other)
                queue.append(other)
    return seen


def deepest(affected: set[uuid.UUID], links: Iterable[ServiceLink]) -> set[uuid.UUID]:
    """Affected services that do not depend on another affected service."""
    callers = {x.caller_id for x in links if x.caller_id in affected and x.callee_id in affected}
    return (affected - callers) or affected
