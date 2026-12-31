"""Decide whether a model answer may be shown.

This proves that every citation refers to real evidence. It cannot prove that the reasoning
is correct, which is why the interface still calls the result a hypothesis.
"""

from typing import Any

from pydantic import ValidationError

from app.schemas.investigation import Claim, Confidence, Hypothesis

_ORDER: tuple[Confidence, ...] = ("low", "medium", "high")
_LIMITS = {"supporting_evidence": 12, "investigation_steps": 10, "remediation": 8}


class InvalidAnswer(Exception):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


def check_answer(text: str, evidence: dict[str, Any]) -> Hypothesis:
    try:
        answer = Hypothesis.model_validate_json(text)
    except ValidationError as exc:
        raise InvalidAnswer(
            [f"{'.'.join(map(str, e['loc'])) or 'answer'}: {e['msg']}" for e in exc.errors()]
        ) from exc

    items = {item["id"]: item for item in evidence["items"]}
    problems: list[str] = []

    def check(claim: Claim | None, name: str) -> None:
        if claim is None:
            return
        if not claim.evidence_ids:
            problems.append(f"{name} cites no evidence")
        for unknown in set(claim.evidence_ids) - items.keys():
            problems.append(f"{name} cites {unknown}, which is not in the evidence")

    check(answer.probable_cause, "probable_cause")
    check(answer.potential_impact, "potential_impact")
    for i, claim in enumerate(answer.supporting_evidence):
        check(claim, f"supporting_evidence[{i}]")
    for i, case in enumerate(answer.similar_cases):
        if items.get(case.evidence_id, {}).get("kind") != "history":
            problems.append(f"similar_cases[{i}] must cite an H ID from the evidence")

    if answer.outcome == "hypothesis" and answer.probable_cause is None:
        problems.append("outcome is hypothesis but probable_cause is null")
    if answer.outcome == "insufficient_evidence":
        if answer.probable_cause is not None:
            problems.append("outcome is insufficient_evidence but probable_cause is set")
        if not answer.missing_evidence:
            problems.append("insufficient_evidence must say what is missing")
    unknown_services = set(answer.affected_services) - set(evidence["services"])
    problems += [f"affected_services names {s}, which is unknown" for s in unknown_services]
    problems += [
        f"{name} has more than {limit} entries"
        for name, limit in _LIMITS.items()
        if len(getattr(answer, name)) > limit
    ]
    if problems:
        raise InvalidAnswer(problems)

    cap, reason = confidence_cap(evidence)
    if answer.outcome == "insufficient_evidence":
        cap, reason = "low", "the evidence was judged insufficient"
    if _ORDER.index(answer.confidence) > _ORDER.index(cap):
        answer.confidence_reason += f" (Lowered from {answer.confidence}: {reason}.)"
        answer.confidence = cap
    return answer


def confidence_cap(evidence: dict[str, Any]) -> tuple[Confidence, str]:
    """Thin evidence cannot support high confidence, whatever the model says."""
    items = evidence["items"]
    abnormal = sum(i["kind"] == "metric" and i["abnormal"] for i in items)
    errors = sum(i["kind"] == "log" and i["level"] in ("ERROR", "CRITICAL") for i in items)
    if abnormal >= 2 and errors >= 1:
        return "high", ""
    if abnormal >= 2 or (abnormal and errors):
        return "medium", "only one abnormal metric or no error logs"
    return "low", "very little abnormal telemetry"
