"""Measure incident retrieval on a small hand-written set.

    python evaluation/retrieval.py [--embedder hashing|fastembed]

Ten past incidents and 20 new ones. "Shared" queries reuse log wording, as a repeat of the same
failure would. "Paraphrased" queries describe the same failure in other words.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from app.ai.embeddings import FastEmbedder, HashingEmbedder

PAST = {
    "db_refused": "High error rate on payments. Database connection failed: connection to server at <str> failed: Connection refused",
    "slow_query": "High latency on inventory. Slow query on stock took <n> ms",
    "memory_leak": "High memory on orders. Memory usage is growing: cart cache holds <n> entries",
    "dns": "High error rate on gateway. Name resolution failed for orders.internal: no such host",
    "cert": "High error rate on payments. TLS handshake failed: certificate has expired",
    "rate_limit": "High error rate on notifications. Provider returned 429 Too Many Requests",
    "deadlock": "High error rate on orders. Deadlock detected while waiting for ShareLock on transaction <n>",
    "disk": "High error rate on search. No space left on device while writing index segment",
    "queue": "High latency on notifications. Consumer lag is <n> messages and rising",
    "config": "High error rate on catalog. KeyError: missing environment variable PRICE_SOURCE",
}
SHARED = {
    "db_refused": "High error rate on orders. Database connection failed: Connection refused to server at <str>",
    "slow_query": "High latency on payments. Slow query on charges took <n> ms",
    "memory_leak": "High memory on gateway. Memory usage is growing: session cache holds <n> entries",
    "dns": "High error rate on orders. Name resolution failed for payments.internal: no such host",
    "cert": "High error rate on gateway. TLS handshake failed: certificate has expired for host <str>",
    "rate_limit": "High error rate on payments. Bank provider returned 429 Too Many Requests",
    "deadlock": "High error rate on inventory. Deadlock detected while waiting for ExclusiveLock",
    "disk": "High error rate on orders. No space left on device while writing log file",
    "queue": "High latency on search. Consumer lag is <n> messages and rising",
    "config": "High error rate on payments. KeyError: missing environment variable BANK_URL",
}
PARAPHRASED = {
    "db_refused": "Charges fail because PostgreSQL does not accept new sessions",
    "slow_query": "Stock lookups became very slow after a table scan",
    "memory_leak": "The process keeps allocating RAM until it is killed",
    "dns": "Hostnames of internal services cannot be looked up",
    "cert": "HTTPS calls break since the SSL cert ran out last night",
    "rate_limit": "The external API is throttling us",
    "deadlock": "Two transactions block each other and one is aborted",
    "disk": "The volume is full so writes fail",
    "queue": "Workers cannot keep up and the backlog grows",
    "config": "The app crashes at startup because a setting is not defined",
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--embedder", choices=["hashing", "fastembed"], default="hashing")
    args = parser.parse_args()
    embedder = HashingEmbedder() if args.embedder == "hashing" else FastEmbedder()
    keys = list(PAST)
    index = np.array([embedder.embed(PAST[k]) for k in keys])
    report: dict = {"embedder": embedder.name, "past_incidents": len(keys)}
    for name, queries in (("shared_wording", SHARED), ("paraphrased", PARAPHRASED)):
        ranks = []
        for key, text in queries.items():
            order = np.argsort(-index @ np.array(embedder.embed(text)))
            ranks.append([keys[i] for i in order].index(key) + 1)
        report[name] = {
            "queries": len(ranks),
            "recall_at_1": sum(r == 1 for r in ranks) / len(ranks),
            "recall_at_3": sum(r <= 3 for r in ranks) / len(ranks),
        }
    path = Path(__file__).with_name(f"retrieval_results_{args.embedder}.json")
    path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
