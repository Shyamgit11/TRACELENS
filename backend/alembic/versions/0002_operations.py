"""owner role, audit log, session details, job tracking and detection verdicts

Revision ID: 0002
Revises: 0001
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

NOW = sa.text("now()")
TS = sa.DateTime(timezone=True)


def _roles(*names: str) -> None:
    op.drop_constraint(op.f("ck_project_members_role"), "project_members", type_="check")
    listed = ",".join(f"'{n}'" for n in names)
    op.create_check_constraint(
        op.f("ck_project_members_role"), "project_members", f"role IN ({listed})"
    )


def upgrade() -> None:
    _roles("viewer", "engineer", "admin", "owner")
    # Every project needs an owner: the admin who joined first.
    op.execute(
        "UPDATE project_members m SET role = 'owner' FROM ("
        "SELECT DISTINCT ON (project_id) project_id, user_id FROM project_members "
        "WHERE role = 'admin' ORDER BY project_id, created_at, user_id) f "
        "WHERE m.project_id = f.project_id AND m.user_id = f.user_id"
    )
    op.add_column("refresh_tokens", sa.Column("user_agent", sa.String(200)))
    op.create_table(
        "audit_events",
        sa.Column("project_id", sa.UUID(), nullable=False),
        sa.Column("actor_id", sa.UUID()),
        sa.Column("action", sa.String(40), nullable=False),
        sa.Column("target", sa.String(320), nullable=False),
        sa.Column("data", postgresql.JSONB(), nullable=False),
        sa.Column("request_id", sa.String(64)),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("created_at", TS, server_default=NOW, nullable=False),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_audit_events_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["actor_id"],
            ["users.id"],
            name=op.f("fk_audit_events_actor_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit_events")),
    )
    op.create_index(
        op.f("ix_audit_events_project_id_created_at"), "audit_events", ["project_id", "created_at"]
    )
    op.create_table(
        "job_runs",
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("last_started_at", TS, nullable=False),
        sa.Column("last_succeeded_at", TS),
        sa.Column("last_failed_at", TS),
        sa.Column("last_error", sa.String(300)),
        sa.Column("last_duration_ms", sa.Integer()),
        sa.Column("runs", sa.BigInteger(), nullable=False),
        sa.Column("failures", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("name", name=op.f("pk_job_runs")),
    )
    op.add_column("anomalies", sa.Column("verdict", sa.String(16)))
    op.add_column("anomalies", sa.Column("verdict_by", sa.UUID()))
    op.create_check_constraint(
        op.f("ck_anomalies_verdict"), "anomalies", "verdict IN ('real','false_alarm')"
    )
    op.create_foreign_key(
        op.f("fk_anomalies_verdict_by_users"),
        "anomalies",
        "users",
        ["verdict_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column("investigations", sa.Column("started_at", TS))
    op.add_column(
        "investigations",
        sa.Column("redeliveries", sa.Integer(), server_default="0", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("investigations", "redeliveries")
    op.drop_column("investigations", "started_at")
    op.drop_constraint(op.f("fk_anomalies_verdict_by_users"), "anomalies", type_="foreignkey")
    op.drop_constraint(op.f("ck_anomalies_verdict"), "anomalies", type_="check")
    op.drop_column("anomalies", "verdict_by")
    op.drop_column("anomalies", "verdict")
    op.drop_table("job_runs")
    op.drop_table("audit_events")
    op.drop_column("refresh_tokens", "user_agent")
    op.execute("UPDATE project_members SET role = 'admin' WHERE role = 'owner'")
    _roles("viewer", "engineer", "admin")
