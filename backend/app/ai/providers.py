"""Language model providers behind one small interface."""

import json
from dataclasses import dataclass
from typing import Any, Protocol, cast

import httpx

from app.core.config import Settings
from app.schemas.investigation import Hypothesis


class ProviderError(Exception):
    """The provider could not give a complete answer. The message is safe to show to users."""


@dataclass(frozen=True)
class Answer:
    text: str
    model: str
    tokens_in: int
    tokens_out: int


class Provider(Protocol):
    name: str
    model: str

    def complete(self, system: str, messages: list[dict[str, str]]) -> Answer: ...


def _schema() -> dict[str, Any]:
    """Every field is required, so the model must state what it leaves empty."""
    return Hypothesis.model_json_schema()


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, settings: Settings):
        import anthropic

        if settings.llm_api_key is None:
            raise ProviderError("No API key is configured")
        self.model = settings.llm_model
        self._max_tokens = settings.llm_max_output_tokens
        self._errors = anthropic.APIError
        self._transform = anthropic.transform_schema
        self._client = anthropic.Anthropic(
            api_key=settings.llm_api_key.get_secret_value(),
            base_url=settings.llm_base_url,
            timeout=settings.llm_timeout_seconds,
            max_retries=2,
        )

    def complete(self, system: str, messages: list[dict[str, str]]) -> Answer:
        try:
            response = self._client.messages.create(
                model=self.model,
                max_tokens=self._max_tokens,
                system=system,
                messages=cast(Any, messages),
                output_config={
                    "format": {
                        "type": "json_schema",
                        "schema": self._transform(_schema()),
                    }
                },
            )
        except self._errors as exc:
            raise ProviderError(f"The AI provider failed ({type(exc).__name__})") from exc
        if response.stop_reason != "end_turn":
            raise ProviderError(f"The AI provider stopped early ({response.stop_reason})")
        text = "".join(block.text for block in response.content if block.type == "text")
        return Answer(
            text, response.model, response.usage.input_tokens, response.usage.output_tokens
        )


class OpenAICompatibleProvider:
    """Any server with the /chat/completions format, including local ones such as Ollama."""

    name = "openai_compatible"

    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None):
        if not settings.llm_base_url:
            raise ProviderError("No base URL is configured")
        self.model = settings.llm_model
        key = settings.llm_api_key.get_secret_value() if settings.llm_api_key else "not-needed"
        self._client = httpx.Client(
            base_url=settings.llm_base_url.rstrip("/") + "/",
            headers={"Authorization": f"Bearer {key}"},
            timeout=settings.llm_timeout_seconds,
            transport=transport,
        )

    def complete(self, system: str, messages: list[dict[str, str]]) -> Answer:
        try:
            response = self._client.post(
                "chat/completions",
                json={
                    "model": self.model,
                    "messages": [{"role": "system", "content": system}, *messages],
                    "response_format": {
                        "type": "json_schema",
                        "json_schema": {"name": "hypothesis", "schema": _schema(), "strict": True},
                    },
                },
            )
            response.raise_for_status()
            body = response.json()
            choice, usage = body["choices"][0], body.get("usage") or {}
            if choice.get("finish_reason") not in (None, "stop"):
                raise ProviderError(f"The AI provider stopped early ({choice['finish_reason']})")
            return Answer(
                choice["message"]["content"] or "",
                body.get("model", self.model),
                usage.get("prompt_tokens", 0),
                usage.get("completion_tokens", 0),
            )
        except (httpx.HTTPError, json.JSONDecodeError, KeyError, IndexError) as exc:
            raise ProviderError(f"The AI provider failed ({type(exc).__name__})") from exc


def build_provider(settings: Settings) -> Provider | None:
    if settings.llm_provider == "anthropic":
        return AnthropicProvider(settings)
    if settings.llm_provider == "openai_compatible":
        return OpenAICompatibleProvider(settings)
    return None
