FROM python:3.13-slim
RUN useradd --create-home --uid 10001 app
WORKDIR /srv
COPY sdk/python /sdk
RUN pip install --no-cache-dir /sdk "fastapi>=0.115,<1" "uvicorn>=0.32"
COPY examples/shop ./
USER app
CMD ["uvicorn", "service:app", "--host", "0.0.0.0", "--port", "8000", "--log-level", "warning"]
