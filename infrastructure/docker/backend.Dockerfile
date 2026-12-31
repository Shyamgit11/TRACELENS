FROM python:3.13-slim AS build
WORKDIR /src
COPY backend/pyproject.toml backend/requirements.lock ./
RUN python -m venv /venv && /venv/bin/pip install --no-cache-dir -r requirements.lock

FROM python:3.13-slim
RUN useradd --create-home --uid 10001 app
COPY --from=build /venv /venv
ENV PATH=/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY backend/alembic.ini ./
COPY backend/alembic ./alembic
COPY backend/app ./app
USER app
EXPOSE 8000
# Only nginx can reach this port, and it sets X-Forwarded-For itself.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
