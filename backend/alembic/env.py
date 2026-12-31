from alembic import context
from app.core.database import get_engine
from app.models import Base


def include_object(obj, name, type_, reflected, compare_to):
    # Daily partitions are created at runtime and are not part of the model metadata.
    return not (type_ == "table" and reflected and "_p" in name and compare_to is None)


with get_engine().connect() as connection:
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        include_object=include_object,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()
