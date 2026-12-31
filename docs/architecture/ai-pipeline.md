# AI pipeline

The language model explains incidents that the detector, or a person, has already opened. It never decides whether something is wrong, and it cannot change anything.

## Steps

1. **Collect.** Anomalies, metrics of connected services that stayed normal, up to 12 error groups, deployments from the last two hours, dependencies, and up to three similar past incidents. Each item gets an ID such as `L2` or `M4`.
2. **Redact.** A second pass over data that was already redacted at ingestion.
3. **Trim.** The least useful items are dropped until the evidence fits 40,000 characters. The number dropped is shown.
4. **Ask.** The provider must return JSON that matches the `Hypothesis` schema.
5. **Check.** See below. One retry is allowed, with the list of problems.
6. **Store.** Evidence, answer, model, prompt version and tokens are kept together.

## What code checks

- The answer matches the Pydantic schema, with no extra fields
- Every claim cites at least one ID, and every ID exists in the evidence
- Past cases are cited only by history IDs
- Named services belong to this system
- "Insufficient evidence" comes without a cause and says what is missing
- Confidence is lowered when evidence is thin: high needs two abnormal metrics and an error log

**What this does not prove.** A real citation can still support a wrong conclusion. That is why the interface says "hypothesis" and puts the evidence beside the claim.

## Without an answer

If no provider is configured, the provider fails, the daily limit is reached or two answers are rejected, the incident gets an evidence report. It is computed from the same evidence: the order of events, the deepest affected service, new errors and services that stayed normal. It names no cause, and the interface says that no AI was used and why.

## Prompt injection

Anyone who can cause a log line can write instructions into it. The defences:

- Evidence is passed as data inside a tag that log text cannot close, and the prompt says never to follow it
- The model has no tools and no write access
- Output is checked and then displayed as plain text
- Only causes confirmed by a person enter memory, so a manipulated answer cannot influence later ones

An attacker could still mislead the text of a hypothesis. Treat unexpected instructions inside logs as a finding.

## Incident memory

When an incident is resolved, an engineer can record the confirmed cause and fix. The symptoms are embedded locally. Retrieval scores 70% text similarity, 15% shared services and 15% shared metrics, and drops anything under 0.45.

Two embedders are available:

| Embedder | Same wording, found first | Other words, found first | Other words, in the top 3 |
| --- | --- | --- | --- |
| `hashing` (default) | 10 of 10 | 1 of 10 | 5 of 10 |
| `fastembed` (bge-small-en-v1.5) | Not measured yet | Not measured yet | Not measured yet |

The default needs no download, and works because a repeated failure usually repeats its log messages. **It matches vocabulary, not meaning.** For semantic search, install the `embeddings` extra and set `TRACELENS_EMBEDDING_PROVIDER=fastembed`. Existing memories must then be saved again. Reproduce the numbers with `python evaluation/retrieval.py`. The test set is small and hand-written.

## Providers

| `TRACELENS_LLM_PROVIDER` | Notes |
| --- | --- |
| `none` | The default. Evidence reports only. |
| `anthropic` | Uses structured outputs. Set `TRACELENS_LLM_API_KEY`. |
| `openai_compatible` | Any server with `/chat/completions`, including local ones. Set `TRACELENS_LLM_BASE_URL`. |

**Status:** both providers are covered by tests against simulated responses. Version 0.1.0 has not been run against a live model yet, so answer quality is unmeasured.
