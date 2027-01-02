# Changelog

This project follows [Semantic Versioning](https://semver.org). Before 1.0, minor versions may break compatibility.

## 0.1.0, not yet released

First version.

- Ingestion of logs, metrics, heartbeats and deployments, with a Python SDK for FastAPI
- Log search and grouping of similar errors
- Anomaly detection with a robust z-score and Isolation Forest, and an evaluation script
- Incidents that open automatically, with assignment, notes, history and conflict detection
- Investigations with checked citations, and an evidence report when no AI answer is available
- Memory of resolved incidents
- Web interface with live updates
- Sample shop with controllable failures

Added in January 2027:

- A new interface: a live 3D map of services, a command palette, a three-part incident view and an evidence graph for the investigator
- EWMA, a third detector
- Recovery of lost investigations, separate queues, and a page that shows the state of the pipeline
- Owner role, audit log, session list, account lockout and API key replacement
- Production Compose file, backup and restore scripts
- Browser test of the complete journey

Upgrading runs migration `0002`, which can be reversed.
