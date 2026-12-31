"""SIMULATION: switch failures on and off in the sample shop.

python simulate.py start payments database --seconds 180
python simulate.py start inventory latency --intensity 1.5
python simulate.py traffic --factor 3
python simulate.py stop
python simulate.py status
"""

import argparse
import os

import httpx

PORTS = {"gateway": 9101, "orders": 9102, "payments": 9103, "inventory": 9104}
URLS = {n: os.environ.get(f"{n.upper()}_URL", f"http://localhost:{p}") for n, p in PORTS.items()}
TRAFFIC = os.environ.get("TRAFFIC_URL", "http://localhost:9100")
HEADERS = {"X-Control-Token": os.environ.get("SHOP_CONTROL_TOKEN", "local-demo-only")}


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    start = commands.add_parser("start")
    start.add_argument("service", choices=URLS)
    start.add_argument("failure", choices=["latency", "errors", "database", "memory"])
    start.add_argument("--seconds", type=float, default=180)
    start.add_argument("--intensity", type=float, default=1.0)
    traffic = commands.add_parser("traffic")
    traffic.add_argument("--factor", type=float, default=3)
    traffic.add_argument("--seconds", type=float, default=180)
    commands.add_parser("stop")
    commands.add_parser("status")
    args = parser.parse_args()

    with httpx.Client(timeout=5, headers=HEADERS) as client:
        if args.command == "start":
            body = {"kind": args.failure, "seconds": args.seconds, "intensity": args.intensity}
            print(
                client.post(f"{URLS[args.service]}/_failure", json=body).raise_for_status().json()
            )
        elif args.command == "traffic":
            params = {"factor": args.factor, "seconds": args.seconds}
            print(client.post(f"{TRAFFIC}/_boost", params=params).raise_for_status().json())
        elif args.command == "stop":
            for url in URLS.values():
                client.delete(f"{url}/_failure").raise_for_status()
            client.post(f"{TRAFFIC}/_boost", params={"factor": 1, "seconds": 0}).raise_for_status()
            print("All failures stopped")
        else:
            for url in [*URLS.values(), TRAFFIC]:
                print(client.get(f"{url}/_status").raise_for_status().json())


if __name__ == "__main__":
    main()
