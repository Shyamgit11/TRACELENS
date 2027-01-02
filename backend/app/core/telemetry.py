"""TraceLens watches itself with OpenTelemetry traces and Prometheus metrics.

Traces are off by default. Set TRACELENS_OTEL_ENABLED=true and the standard
OTEL_EXPORTER_OTLP_ENDPOINT variable to send them to a collector.
"""

from fastapi import FastAPI
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.celery import CeleryInstrumentor
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from prometheus_client import Counter, Gauge, Histogram

from app.core.config import get_settings
from app.core.database import get_engine

HTTP_REQUESTS = Counter(
    "tracelens_http_requests_total", "HTTP requests", ["method", "route", "status"]
)
HTTP_SECONDS = Histogram(
    "tracelens_http_request_seconds", "HTTP request duration", ["method", "route"]
)
LIVE_CONNECTIONS = Gauge("tracelens_live_connections", "Open live-update sockets")
INGESTED = Counter("tracelens_ingested_items_total", "Telemetry items", ["kind", "outcome"])


def _provider(service: str) -> None:
    provider = TracerProvider(resource=Resource.create({"service.name": service}))
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    trace.set_tracer_provider(provider)
    SQLAlchemyInstrumentor().instrument(engine=get_engine())
    CeleryInstrumentor().instrument()


def instrument_api(app: FastAPI) -> None:
    if get_settings().otel_enabled:
        _provider("tracelens-api")
        FastAPIInstrumentor.instrument_app(app, excluded_urls="health,metrics")


def instrument_worker() -> None:
    if get_settings().otel_enabled:
        _provider("tracelens-worker")
