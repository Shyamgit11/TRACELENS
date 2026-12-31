from fastapi import APIRouter, status

from app.api.deps import IngestDep, SessionDep
from app.core.telemetry import INGESTED
from app.schemas.ingest import DeploymentIn, HeartbeatIn, IngestOut, LogBatch, MetricBatch
from app.services.ingest import IngestService

router = APIRouter(prefix="/ingest", tags=["Ingestion"])


def _count(kind: str, result: IngestOut) -> IngestOut:
    INGESTED.labels(kind, "accepted").inc(result.accepted)
    INGESTED.labels(kind, "rejected").inc(len(result.rejected))
    return result


@router.post("/logs", status_code=status.HTTP_202_ACCEPTED)
def ingest_logs(batch: LogBatch, project_id: IngestDep, session: SessionDep) -> IngestOut:
    """Store structured logs. Valid items are kept even when others are rejected."""
    return _count("logs", IngestService(session, project_id).logs(batch))


@router.post("/metrics", status_code=status.HTTP_202_ACCEPTED)
def ingest_metrics(batch: MetricBatch, project_id: IngestDep, session: SessionDep) -> IngestOut:
    """Store 10-second windows of request counts, latency histograms and resource usage."""
    return _count("metrics", IngestService(session, project_id).metrics(batch))


@router.post("/heartbeats", status_code=status.HTTP_202_ACCEPTED)
def ingest_heartbeat(beat: HeartbeatIn, project_id: IngestDep, session: SessionDep) -> IngestOut:
    """Send every 15 seconds. Also declares which services this one depends on."""
    return _count("heartbeats", IngestService(session, project_id).heartbeat(beat))


@router.post("/deployments", status_code=status.HTTP_202_ACCEPTED)
def ingest_deployment(data: DeploymentIn, project_id: IngestDep, session: SessionDep) -> IngestOut:
    """Record a release, so an investigation can relate it to a failure."""
    return _count("deployments", IngestService(session, project_id).deployment(data))
