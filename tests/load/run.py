#!/usr/bin/env python3
"""Run k6 on a separate machine through the loopback SSH tunnel."""

import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request


ROOT = Path(__file__).resolve().parent
BASE = "http://127.0.0.1:18080"
PROM = f"{BASE}/__ksapi_load/prom/query"
GUARD = 'max({__name__=~"ksapi_load_guard_.*"}) and count({__name__=~"ksapi_load_guard_.*"}) == 5'
RECOVERY = ('(sum(proxiapp_proxy_active_requests) or vector(0)) or '
            '{__name__=~"proxiapp_proxy_queued_requests|ksapi_load_(mock_active|leases_active|balance_holds|leases_expired)"}')
RECOVERY_METRICS = (
    "proxiapp_proxy_queued_requests",
    "ksapi_load_mock_active",
    "ksapi_load_leases_active",
    "ksapi_load_balance_holds",
    "ksapi_load_leases_expired",
)
LADDER = [10, 25, 50, 100, 150, 200]
CONTEXTS = [1024, 4096, 8192, 16384, 32768, 65536, 131072]
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def fetch(url):
    with HTTP.open(url, timeout=6) as response:
        return json.load(response)


def query(expression, when=None):
    params = {"query": expression}
    if when is not None:
        params["time"] = when
    payload = fetch(f"{PROM}?{urllib.parse.urlencode(params)}")
    if payload["status"] != "success":
        raise RuntimeError(f"Prometheus query failed: {expression}")
    return payload["data"]["result"]


def scalar(expression, when=None):
    result = query(expression, when)
    if len(result) != 1:
        raise RuntimeError(f"Expected one Prometheus result: {expression}")
    return float(result[0]["value"][1])


def measure_stage(started, ended):
    window = max(10, math.ceil(ended - started))
    expressions = {
        "peak_active_generations": f"max_over_time((sum(proxiapp_proxy_active_requests) or vector(0))[{window}s:5s])",
        "peak_queued_requests": f"max_over_time(proxiapp_proxy_queued_requests[{window}s])",
        "peak_api_db_active": f"max_over_time(ksapi_load_db_api_active[{window}s])",
        "min_available_ram_bytes": f"min_over_time(node_memory_MemAvailable_bytes[{window}s])",
    }
    return {name: scalar(expression, ended) for name, expression in expressions.items()}


def wait_recovery(max_wait=140):
    # Require new scrapes after the end of traffic. An active lease and a
    # temporary balance hold must both clear before the next stage.
    time.sleep(6)
    deadline = time.monotonic() + max_wait
    stats = {}
    while time.monotonic() < deadline:
        stats = {item["metric"].get("__name__", "active_gateway"): float(item["value"][1])
                 for item in query(RECOVERY)}
        if all(name in stats for name in (*RECOVERY_METRICS, "active_gateway")) and all(value == 0 for value in stats.values()):
            return stats
        time.sleep(5)
    raise RuntimeError(f"Resources did not return to zero: {stats}")


def values(raw):
    try:
        result = [int(item) for item in raw.split(",")]
    except ValueError as error:
        raise argparse.ArgumentTypeError("Enter comma-separated integers") from error
    if not result or sorted(set(result)) != result or result[0] < 1:
        raise argparse.ArgumentTypeError("Enter positive, strictly ascending values")
    return result


def stages(args):
    if args.profile == "ramp":
        for count in LADDER + args.extra:
            yield "concurrency", f"vu-{count}", {"LOAD_VUS": count}
    elif args.profile == "rate":
        for rate in args.rates:
            yield "rate", f"rps-{rate}", {"LOAD_RPS": rate}
    elif args.profile == "context":
        for size in CONTEXTS:
            yield "context", f"tokens-{size}", {"LOAD_CONTEXT": size}
    else:
        yield args.profile, args.profile, {}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=["smoke", "ramp", "concurrency", "rate", "spike", "soak", "context", "cancel", "invalid", "shared_ip", "queue", "catalog"])
    parser.add_argument("--vus", type=int, default=10)
    parser.add_argument("--duration", help="k6 duration, e.g. 3m")
    parser.add_argument("--generation-ms", type=int)
    parser.add_argument("--context", type=int, default=1024)
    parser.add_argument("--rates", type=values, default=[5, 10, 20, 40])
    parser.add_argument("--rps", type=int, default=8, help="Rate for invalid and shared-IP scenarios")
    parser.add_argument("--extra", type=values, default=[], help="Extra ramp levels above 200")
    parser.add_argument("--mixed", action="store_true", help="Mix context sizes and durations in ramp or spike")
    parser.add_argument("--no-background", action="store_true")
    parser.add_argument("--no-remote-write", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.vus <= 200 or any(count <= 200 or count > 1000 for count in args.extra):
        parser.error("Use 1–200 VUs for standalone profiles, and --extra 250,300,... for guarded ramps beyond 200")
    if args.extra and args.profile != "ramp":
        parser.error("--extra is for the verified ramp ladder only")
    if args.mixed and args.profile not in ("ramp", "spike"):
        parser.error("--mixed is for ramp and spike. Soak already uses the mixed workload.")
    if not shutil.which("k6"):
        parser.error("Install k6 on the machine running this script")
    if fetch(f"{BASE}/__ksapi_load/identity").get("service") != "ksapi-load-v1-isolated":
        raise RuntimeError("The fixed loopback port must point to the isolated Ksapi test lab")
    if scalar(GUARD) != 0:
        raise RuntimeError("The lab did not pass the Prometheus readiness guard")

    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    output = ROOT / "results" / f"{stamp}-{args.profile}"
    output.mkdir(parents=True)
    for profile, stage, overrides in stages(args):
        stage_name = f"{stamp}-{stage}"
        baseline_cancellations = scalar("ksapi_load_mock_cancelled_total")
        baseline_started = scalar("ksapi_load_mock_started_total")
        wait_recovery()
        if scalar(GUARD) != 0:
            raise RuntimeError(f"Host has not recovered enough for {stage}")
        generation = args.generation_ms if args.generation_ms is not None else (250 if profile == "rate" else 5000)
        tuning = {
            "LOAD_PROFILE": profile, "LOAD_STAGE": stage_name, "LOAD_VUS": args.vus, "LOAD_CONTEXT": args.context,
            "LOAD_DURATION": args.duration or ("1h" if profile == "soak" else "2m"),
            "LOAD_GENERATION_MS": generation, "LOAD_RPS": args.rps,
            "LOAD_BACKGROUND": int(not args.no_background), "LOAD_MIXED": int(args.mixed),
            **overrides,
        }
        # Do not let inherited k6 overrides change the destination, scenarios or thresholds.
        env = {key: value for key, value in os.environ.items()
               if not key.startswith("K6_") and key.lower() not in ("http_proxy", "https_proxy", "all_proxy")}
        env.update({key: str(value) for key, value in tuning.items()})
        command = ["k6", "run", "--quiet", "--summary-export", str(output / f"{stage}.json"),
                   "--log-output", f"file={output / (stage + '.log')}"]
        if not args.no_remote_write:
            command += ["-o", "experimental-prometheus-rw"]
            env.update(K6_PROMETHEUS_RW_SERVER_URL=f"{BASE}/__ksapi_load/prom/write",
                       K6_PROMETHEUS_RW_TREND_STATS="p(95),p(99),avg",
                       K6_PROMETHEUS_RW_STALE_MARKERS="true")
        print(f"\n>>>> {stage_name}  {tuning}", flush=True)
        started = time.time()
        result = subprocess.run(command + [str(ROOT / "load.js")], cwd=ROOT, env=env, check=False)
        ended = time.time()
        record = {"stage": stage_name, "started_utc_unix": started, "ended_utc_unix": ended,
                  "exit_code": result.returncode, "configuration": tuning}
        with (output / "stages.jsonl").open("a", encoding="utf-8") as file:
            file.write(json.dumps(record) + "\n")
        if result.returncode:
            raise RuntimeError(f"k6 stopped with code {result.returncode} at {stage}. No higher stage was run. See {output}")
        report = measure_stage(started, ended)
        (output / f"{stage}-server.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        recovery = wait_recovery()
        cancelled = scalar("ksapi_load_mock_cancelled_total") - baseline_cancellations
        started_count = scalar("ksapi_load_mock_started_total") - baseline_started
        if cancelled < 0 or started_count < 0:
            raise RuntimeError("The mock restarted during the stage, invalidating the measurements")
        if profile in ("smoke", "cancel") and cancelled <= 0:
            raise RuntimeError("Client timeouts did not propagate to the mock provider")
        if profile == "invalid" and started_count:
            raise RuntimeError("The invalid-key scenario unexpectedly contacted the mock model API")
        recovery.update(mock_started_delta=started_count, mock_cancelled_delta=cancelled)
        (output / f"{stage}-recovery.json").write_text(json.dumps(recovery, indent=2) + "\n", encoding="utf-8")
        if args.profile == "ramp" and report["peak_active_generations"] < tuning["LOAD_VUS"] * 0.9:
            raise RuntimeError(f"{stage} did not reach 90% of the requested active generations. No higher stage was run.")
    print(f"Completed load test. Results: {output}")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError) as error:
        sys.exit(str(error))
