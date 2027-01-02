"""Create a demo account, project, API key and a few sample past incidents.

    python -m app.seed_demo            prints the sign-in details and the API key
    python -m app.seed_demo --key-file /shared/key   also saves the key for the sample shop

The sample incidents are marked is_sample and are labelled "Sample" in the interface.
"""

import argparse
import os
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from app.ai.embeddings import get_embedder
from app.ai.memory import describe
from app.core.config import get_settings
from app.core.database import session_scope
from app.core.security import hash_password
from app.models.identity import Project, ProjectMember, Role, User
from app.models.incident import IncidentMemory
from app.repositories.identity import IdentityRepository
from app.schemas.identity import ApiKeyIn
from app.services.projects import ProjectService

EMAIL = "demo@tracelens.dev"
SAMPLES: list[dict[str, Any]] = [
    {
        "title": "High error rate on payments",
        "services": ["orders", "payments"], "metrics": ["error_rate", "latency_p95"],
        "messages": ['Database connection failed: connection to server at <str>, port <n> failed: '
                     "Connection refused", "Call to payments returned <n>"],
        "cause": "The payments database reached its connection limit after a reporting job opened "
                 "connections and never closed them.",
        "resolution": "Stopped the reporting job, restarted the connection pool, and moved the job "
                      "to a read replica with its own limit.",
    },
    {
        "title": "High latency on inventory",
        "services": ["inventory", "orders", "gateway"], "metrics": ["latency_p95"],
        "messages": ["Slow query on stock took <n> ms"],
        "cause": "A new filter on the stock table had no index, so every reservation scanned the "
                 "whole table.",
        "resolution": "Added the missing index without locking the table. Latency returned to "
                      "normal within minutes.",
    },
    {
        "title": "High memory on orders",
        "services": ["orders"], "metrics": ["memory"],
        "messages": ["Memory usage is growing: cart cache holds <n> entries"],
        "cause": "The in-process cart cache had no size limit.",
        "resolution": "Limited the cache to 10,000 entries and added an expiry time.",
    },
]  # fmt: skip


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--key-file", type=Path, help="also write the API key to this file")
    args = parser.parse_args()
    if args.key_file and args.key_file.exists():
        print(f"Already set up: {args.key_file} exists")
        return
    if get_settings().environment == "production":
        raise SystemExit("The demo account is not created in production")

    password = os.environ.get("TRACELENS_DEMO_PASSWORD") or secrets.token_urlsafe(12)
    created = False
    with session_scope() as session:
        repo = IdentityRepository(session)
        user = repo.user_by_email(EMAIL)
        if user is None:
            created = True
            user = User(email=EMAIL, name="Demo Engineer", password_hash=hash_password(password))
            project = Project(name="Sample shop")
            session.add_all([user, project])
            session.flush()
            session.add(
                ProjectMember(project_id=project.id, user_id=user.id, role=Role.OWNER.value)
            )
            embedder, now = get_embedder(), datetime.now(UTC)
            for n, s in enumerate(SAMPLES, 1):
                text = describe(s["title"], s["services"], s["metrics"], s["messages"])
                session.add(
                    IncidentMemory(
                        project_id=project.id,
                        title=s["title"],
                        symptoms=text,
                        affected_services=s["services"],
                        metrics=s["metrics"],
                        cause=s["cause"],
                        resolution=s["resolution"],
                        is_sample=True,
                        verified_by=user.id,
                        occurred_at=now - timedelta(days=12 * n),
                        embedding_model=embedder.name,
                        embedding=embedder.embed(text),
                    )
                )
            session.flush()
        project_id = repo.memberships(user.id)[0].project_id
        key = ProjectService(session).create_key(project_id, ApiKeyIn(name="Sample shop"), user).key
    if args.key_file:
        args.key_file.write_text(key)
    print(f"Email:    {EMAIL}")
    print(f"Password: {password if created else '(unchanged, set when first created)'}")
    print(f"API key:  {key}")


if __name__ == "__main__":
    main()
