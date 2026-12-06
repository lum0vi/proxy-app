#!/usr/bin/env python3
"""Run k6 on a separate machine through the loopback SSH tunnel."""

import argparse
from collections import defaultdict
import json
import math
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from body_monitor import generator_memory, memory_guard_reason


ROOT = Path(__file__).resolve().parent
BASE = "http://127.0.0.1:18080"
PROM = f"{BASE}/__ksapi_load/prom/query"
GUARD = 'max({__name__=~"ksapi_load_guard_.*"}) and count({__name__=~"ksapi_load_guard_.*"}) == 5'
RECOVERY = ('(sum(proxiapp_proxy_active_requests) or vector(0)) or '
            '{__name__=~"proxiapp_proxy_(queued_requests|admission_active_slots|admission_body_reserved_bytes|sse_buffered_bytes)|ksapi_load_(mock_active|leases_active|balance_holds|leases_expired)"}')
RECOVERY_METRICS = (
    "proxiapp_proxy_queued_requests",
    "proxiapp_proxy_admission_active_slots",
    "proxiapp_proxy_admission_body_reserved_bytes/active",
    "proxiapp_proxy_admission_body_reserved_bytes/queued",
    "proxiapp_proxy_sse_buffered_bytes",
    "ksapi_load_mock_active",
    "ksapi_load_leases_active",
    "ksapi_load_balance_holds",
    "ksapi_load_leases_expired",
)
LADDER = [10, 25, 50, 100, 150, 200]
CONTEXTS = [1024, 4096, 8192, 16384, 32768, 65536, 131072]
MIB = 1024 * 1024
BODY_LADDER = [(64, 4), (128, 4), (256, 4), (512, 4), (768, 4), (1024, 8), (1536, 8), (2048, 16)]
BODY_TRANSITION_MARGIN = 512 * MIB
BODY_PROFILES = ("body-budget", "body-smoke")
LIMIT_PROFILE = "global-limits"
SSE_PROFILE = "sse-budget"
SSE_LADDER = (256, 512, 1024)
LIMIT_CONFIG = {"MAX_ACTIVE_REQUESTS": 200, "ACTIVE_BODY_BYTES": 256 * MIB, "MAX_QUEUED_REQUESTS": 128,
                "QUEUED_BODY_BYTES": 32 * MIB, "CONCURRENCY_WAIT_MS": 10000, "MAX_BODY_BYTES": 32 * MIB,
                "REQUESTS_PER_SECOND": 100, "BODY_BYTES_PER_SECOND": 25 * MIB}
BODY_STATUS = f"{BASE}/__ksapi_load/body/status"
BODY_RESET = f"{BASE}/__ksapi_load/body/reset"
BODY_SAFETY = f"{BASE}/__ksapi_load/body/safety"
BODY_HOST = (
    'label_replace(100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[30s]))), "metric", "host_cpu_percent", "", "") or '
    'label_replace(rate(proxiapp_process_cpu_seconds_total[30s]), "metric", "api_cpu_cores", "", "") or '
    'node_memory_MemAvailable_bytes or proxiapp_nodejs_eventloop_lag_p99_seconds or ksapi_load_body_mock_rss_bytes or '
    'label_replace(proxiapp_proxy_sse_buffered_bytes, "metric", "proxiapp_proxy_sse_buffered_bytes", "", "")'
)
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def fetch(url, timeout=6):
    with HTTP.open(url, timeout=timeout) as response:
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
        "peak_global_slots": f"max_over_time(proxiapp_proxy_admission_active_slots[{window}s])",
        "peak_active_body_reservation": f'max_over_time(proxiapp_proxy_admission_body_reserved_bytes{{state="active"}}[{window}s])',
        "peak_queued_body_reservation": f'max_over_time(proxiapp_proxy_admission_body_reserved_bytes{{state="queued"}}[{window}s])',
        "peak_api_db_active": f"max_over_time(ksapi_load_db_api_active[{window}s])",
        "min_available_ram_bytes": f"min_over_time(node_memory_MemAvailable_bytes[{window}s])",
    }
    return {name: scalar(expression, ended) for name, expression in expressions.items()}


def wait_recovery(max_wait=140, with_bodies=False):
    # Require new scrapes after the end of traffic. An active lease and a
    # temporary balance hold must both clear before the next stage.
    time.sleep(6)
    deadline = time.monotonic() + max_wait
    stats = {}
    while time.monotonic() < deadline:
        try:
            stats = {}
            for item in query(RECOVERY):
                labels = item["metric"]
                name = labels.get("__name__", "active_gateway")
                if name == "proxiapp_proxy_admission_body_reserved_bytes":
                    name = f"{name}/{labels['state']}"
                stats[name] = float(item["value"][1])
            if all(name in stats for name in (*RECOVERY_METRICS, "active_gateway")) and all(value == 0 for value in stats.values()):
                if not with_bodies:
                    return stats
                latest = fetch(BODY_STATUS)
                if latest["spoolReady"] and all(latest["totals"][name] == 0 for name in
                    ("unique_bytes", "logical_bytes", "complete_bytes", "prepared_bytes", "request_count", "spool_files", "spool_bytes")):
                    return {**stats, "body": latest}
        except (OSError, RuntimeError, ValueError):
            if not with_bodies:
                raise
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
    if args.profile == LIMIT_PROFILE:
        for case, duration, vus, generation in (
            ("slots", "27s", 1, 24_000), ("rate", "12s", 1, 250), ("bytes", "35s", 1, 20_000),
            ("oversize", "5s", 1, 1000), ("cancel", "8s", 10, 8000), ("mixed", "10m", 60, 8000),
        ):
            yield LIMIT_PROFILE, case, {"LOAD_LIMIT_CASE": case, "LOAD_DURATION": duration, "LOAD_VUS": vus,
                                       "LOAD_GENERATION_MS": generation, "LOAD_RPS": 140, "LOAD_CONTEXT": 1024,
                                       "LOAD_DASHBOARD_RPM": 60, "LOAD_KEY_CATALOG_RPM": 12, "LOAD_CHECKOUT_RPM": 12}
    elif args.profile == SSE_PROFILE:
        for size in (size for size in SSE_LADDER if size <= args.sse_max_mib):
            yield SSE_PROFILE, f"sse-{size}mib", {"LOAD_VUS": size // 16, "LOAD_DURATION": "56s",
                                                  "LOAD_SSE_TARGET_BYTES": size * MIB}
    elif args.profile == "ramp":
        for count in LADDER + args.extra:
            yield "concurrency", f"vu-{count}", {"LOAD_VUS": count}
    elif args.profile == "rate":
        for rate in args.rates:
            yield "rate", f"rps-{rate}", {"LOAD_RPS": rate}
    elif args.profile == "context":
        for size in CONTEXTS:
            yield "context", f"tokens-{size}", {"LOAD_CONTEXT": size}
    elif args.profile in BODY_PROFILES:
        if args.profile == "body-smoke":
            matrix = [(args.body_size_mib, args.body_size_mib)]
        else:
            totals = [(budget, size) for budget, size in BODY_LADDER if budget <= args.body_max_mib]
            sizes = [(256, size) for size in (8, 16, 32)] if args.body_max_mib >= 256 else []
            matrix = {"totals": totals, "sizes": sizes, "all": totals + sizes}[args.body_matrix]
        for budget, size in matrix:
            yield args.profile, f"body-{budget}mib-{size}mib", {
                "LOAD_VUS": budget // size, "LOAD_BODY_BYTES": size * MIB, "LOAD_BODY_TARGET_BYTES": budget * MIB,
                "LOAD_DURATION": "60s" if args.profile == "body-budget" else "12s",
                "BODY_RAMP_SECONDS": math.ceil(budget / 64) * 3 if budget >= 512 else 0,
            }
    else:
        yield args.profile, args.profile, {}


def run_body(command, environment, output, stage):
    baseline = fetch(urllib.request.Request(BODY_RESET, method="POST", data=b""))
    if not baseline.get("ready"):
        raise RuntimeError("The body probe is not ready")
    base_host = fetch(BODY_SAFETY, timeout=1)
    if base_host["available"] < base_host["floor"] + BODY_TRANSITION_MARGIN:
        raise RuntimeError("Not enough available RAM to start the body stage with headroom")
    latest, traces, peaks = None, defaultdict(list), {}
    stop_event = threading.Event()
    stop_reasons = []
    safety_summary = {"min_available_bytes": base_host["available"], "peak_host_cpu_percent": 0.0, "peak_generator_rss_bytes": 0}

    def request_stop(process, reason):
        stop_reasons.append(reason)
        if process.poll() is None:
            process.terminate()

    def watch_memory(process):
        previous = base_host
        with (output / f"{stage}-safety.jsonl").open("w", encoding="utf-8") as file:
            while not stop_event.is_set() and process.poll() is None:
                row = {"utc_unix": time.time()}
                reason = None
                try:
                    host = fetch(BODY_SAFETY, timeout=0.8)
                    row["mem_available_bytes"] = host["available"]
                    row["mem_floor_bytes"] = host["floor"]
                    safety_summary["min_available_bytes"] = min(safety_summary["min_available_bytes"], host["available"])
                    elapsed_ticks = host["cpuTotal"] - previous["cpuTotal"]
                    if elapsed_ticks > 0:
                        busy = 100 * (1 - (host["cpuIdle"] - previous["cpuIdle"]) / elapsed_ticks)
                        row["host_cpu_percent"] = busy
                        safety_summary["peak_host_cpu_percent"] = max(safety_summary["peak_host_cpu_percent"], busy)
                    reason = memory_guard_reason(previous, host)
                    previous = host
                except (OSError, ValueError, KeyError) as error:
                    reason = f"Fast target memory telemetry unavailable: {error}"
                try:
                    usage = generator_memory(process.pid)
                    row["k6"] = usage
                    safety_summary["peak_generator_rss_bytes"] = max(safety_summary["peak_generator_rss_bytes"], usage["peak_rss_bytes"])
                except OSError as error:
                    row["generator_error"] = str(error)
                if reason:
                    row["stop_reason"] = reason
                file.write(json.dumps(row) + "\n")
                file.flush()
                if reason:
                    request_stop(process, reason)
                    return
                stop_event.wait(0.5)

    with (output / f"{stage}-body-samples.jsonl").open("w", encoding="utf-8") as file:
        def capture():
            nonlocal latest
            sample = {"utc_unix": time.time()}
            try:
                snapshot = fetch(BODY_STATUS)
                if snapshot["boot"] != baseline["boot"]:
                    sample["probe_restarted"] = True
                elif snapshot["spoolReady"]:
                    latest = snapshot
                sample["body"] = snapshot
                traces["complete_bytes"].append(snapshot["totals"]["complete_bytes"])
                traces["unique_bytes"].append(snapshot["totals"]["unique_bytes"])
            except (OSError, RuntimeError, ValueError) as error:
                sample["body_error"] = str(error)
            try:
                metrics = {row["metric"].get("metric") or row["metric"].get("__name__"): float(row["value"][1])
                           for row in query(BODY_HOST)}
                sample["host"] = {name: value for name, value in metrics.items() if math.isfinite(value)}
                for name, value in sample["host"].items():
                    traces[name].append(value)
            except (OSError, RuntimeError, ValueError) as error:
                sample["host_error"] = str(error)
            file.write(json.dumps(sample, allow_nan=False) + "\n")
            file.flush()
            if sample.get("probe_restarted"):
                return "The body probe restarted during the stage"
            if latest and latest["memoryPeak"]["heapUsed"] >= latest["heapLimit"] * 0.85:
                return "API reached 85% of the V8 heap limit"
            return None

        with subprocess.Popen(command, cwd=ROOT, env=environment) as process:
            guard = threading.Thread(target=watch_memory, args=(process,), daemon=True)
            guard.start()
            try:
                while process.poll() is None:
                    reason = capture()
                    if reason:
                        request_stop(process, reason)
                        break
                    try:
                        process.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        pass
                result = process.wait()
                reason = capture()
                if reason and reason not in stop_reasons:
                    stop_reasons.append(reason)
            finally:
                stop_event.set()
                guard.join()
                if process.poll() is None:
                    process.terminate()
    for name, values in traces.items():
        peaks[name] = {"min": min(values), "max": max(values), "median": statistics.median(values), "samples": len(values)}
    diagnostics = {"baseline": baseline, "baseline_host": base_host, "last_probe": latest, "samples": peaks,
                   "safety": safety_summary, "stop_reasons": stop_reasons}
    if latest and latest["peak"]["complete_bytes"]:
        peak_body = latest["peak"]["complete_bytes"]
        diagnostics["incremental_api_rss_per_body_byte"] = (latest["memoryPeak"]["rss"] - baseline["processBaseline"]["rss"]) / peak_body
        diagnostics["host_available_loss_per_body_byte"] = (base_host["available"] - safety_summary["min_available_bytes"]) / peak_body
    (output / f"{stage}-body.json").write_text(json.dumps(diagnostics, indent=2) + "\n", encoding="utf-8")
    return result, diagnostics


def limit_result(stage, output, exit_code, diagnostic, server, recovery, mock_started, mock_cancelled):
    problems = list(diagnostic["stop_reasons"])
    snapshot = diagnostic["last_probe"] or {}
    limits = snapshot.get("limits", {})
    summary = output / f"{stage}.json"
    metrics = json.loads(summary.read_text(encoding="utf-8")).get("metrics", {}) if summary.exists() else {}
    values = {name: metric.get("values", metric) for name, metric in metrics.items()}
    peak = limits.get("peak", {})
    rejected = limits.get("rejections", {})
    control = {name.removeprefix("load_control_ms") or "all": stats for name, stats in values.items()
               if name.startswith("load_control_ms")}

    def require(condition, message):
        if not condition:
            problems.append(message)

    require(exit_code == 0, f"k6 exit code {exit_code}")
    require("error" not in recovery, f"Recovery failed: {recovery.get('error')}")
    require("error" not in server, f"Prometheus stage metrics unavailable: {server.get('error')}")
    require(bool(diagnostic["safety"]["peak_generator_rss_bytes"]), "No independent k6 RSS measurement")
    require(limits.get("config") == LIMIT_CONFIG, "Missing telemetry or admission settings changed during the test")
    require(mock_started >= 0 and mock_cancelled >= 0, "Mock provider counters reset during the test")
    for metric, ceiling in {"activeRequests": 200, "queuedRequests": 128, "activeBytes": 256 * MIB,
                            "queuedBytes": 32 * MIB}.items():
        require(0 <= peak.get(metric, -1) <= ceiling, f"Invalid or excessive {metric} peak")
    require(0 <= limits.get("peakTotalBytes", -1) <= 288 * MIB, "Invalid or excessive combined byte reservation")
    require(0 <= limits.get("peakRequestsPerSecond", -1) <= 100, "Invalid or excessive one-second request total")
    require(0 <= limits.get("peakIngressPerSecond", -1) <= 25 * MIB + MIB // 4,
            "One-second bandwidth exceeded 25 MiB plus the 256 KiB token bucket burst, or data is missing")

    if stage in ("slots", "rate", "bytes"):
        for route in ("account", "balance", "orders", "order_create", "webhook"):
            pressure = values.get(f"load_control_ms{{route:{route},window:pressure}}", {})
            require(pressure.get("count", 0) > 0 and pressure.get("p(95)", math.inf) < 750,
                    f"{route} has missing samples or p95 >= 750 ms during pressure")
    if stage in ("slots", "bytes"):
        require(rejected.get("AI_RATE_LIMIT", 0) == 0, "RPS limit interfered with the isolated capacity check")
    if stage == "slots":
        wait = values.get("load_limit_queue_wait_ms", {})
        require(peak.get("activeRequests") == 200 and server.get("peak_active_generations") == 200,
                "Did not observe 200 gateway slots and 200 active upstream generations")
        require(peak.get("queuedRequests") == 128 and rejected.get("AI_QUEUE_FULL", 0) > 0,
                "Did not observe 128 queued requests with a queue-full rejection")
        require(peak.get("queuedBytes", 32 * MIB) < 32 * MIB, "Queue count was not isolated from byte exhaustion")
        require(rejected.get("AI_QUEUE_TIMEOUT", 0) > 0 and wait.get("min", 0) >= 9700
                and wait.get("p(95)", math.inf) <= 12_500, "Did not observe 429 after the 10-second queue deadline")
    if stage == "rate":
        require(limits.get("peakRequestsPerSecond") == 100 and rejected.get("AI_RATE_LIMIT", 0) > 0,
                "Did not reach 100 accepted requests in a second followed by a rate rejection")
        require(peak.get("activeRequests") == 0, "RPS stage unexpectedly used generation slots")
    if stage == "bytes":
        require(peak.get("activeBytes") == 256 * MIB and peak.get("activeRequests", 200) < 200,
                "Did not isolate the 256 MiB budget from generation slot exhaustion")
        require(snapshot.get("peak", {}).get("complete_bytes", 0) >= 256 * MIB,
                "Did not observe 256 MiB of fully received bodies held concurrently")
        require(peak.get("queuedBytes") == 32 * MIB and peak.get("queuedRequests") == 1
                and rejected.get("AI_QUEUE_FULL", 0) > 0 and limits.get("peakTotalBytes") == 288 * MIB,
                "Did not independently fill the 32 MiB queue and reject another body")
        require(limits.get("peakIngressPerSecond", 0) >= 24 * MIB, "Offered body traffic did not reach the 25 MiB/s limiter")
        require(values.get("load_limit_success", {}).get("count", 0) >= 8, "Some of the eight 32 MiB active requests did not finish")
    if stage == "oversize":
        require(values.get("load_limit_oversized", {}).get("count") == 1
                and peak.get("activeRequests") == 0 and limits.get("receivedBytes") == 0 and mock_started == 0,
                "Expected one HTTP 413 before a body reached model admission")
    if stage == "cancel":
        require(mock_cancelled > 0 and peak.get("activeRequests", 0) > 0,
                "No upstream cancellation or active slot was observed")
    if stage == "mixed":
        require(values.get("load_limit_success", {}).get("count", 0) > 0, "No successful mock generations in mixed traffic")
        for route in ("account", "balance", "key_catalog", "orders", "order_create", "webhook"):
            require(values.get(f"load_control_ms{{route:{route}}}", {}).get("count", 0) > 0,
                    f"No {route} samples in mixed traffic")
    return {"stage": stage, "passed": not problems, "problems": problems, "limits": limits, "server": server,
            "mock_started": mock_started, "mock_cancelled": mock_cancelled, "safety": diagnostic["safety"], "recovery": recovery,
            "control_latency_ms": control, "queue_timeout_ms": values.get("load_limit_queue_wait_ms", {}),
            "http_413": values.get("load_limit_oversized", {}).get("count", 0),
            "successful_generations": values.get("load_limit_success", {}).get("count", 0),
            "api_peak_memory": snapshot.get("memoryPeak", {}),
            "sampled_host_metrics": diagnostic["samples"],
            "k6_threshold_failures": [f"{name}: {check}" for name, metric in metrics.items()
                                      for check, breached in metric.get("thresholds", {}).items() if breached]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=["smoke", "ramp", "concurrency", "rate", "spike", "soak", "context", "cancel", "invalid", "shared_ip", "queue", "catalog", LIMIT_PROFILE, SSE_PROFILE, *BODY_PROFILES])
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
    parser.add_argument("--body-matrix", choices=["totals", "sizes", "all"], default="all")
    parser.add_argument("--body-max-mib", choices=[budget for budget, _ in BODY_LADDER], type=int, default=2048)
    parser.add_argument("--body-size-mib", choices=[4, 8, 16, 32], type=int, default=4, help="Body size for body-smoke")
    parser.add_argument("--sse-max-mib", choices=SSE_LADDER, type=int, default=1024)
    args = parser.parse_args()
    checking_limits = args.profile == LIMIT_PROFILE
    checking_sse = args.profile == SSE_PROFILE
    with_bodies = args.profile in BODY_PROFILES or checking_limits or checking_sse
    if with_bodies and (args.duration or args.no_background):
        parser.error("Body and global-limit profiles have fixed durations and require background traffic")
    if with_bodies and not (sys.platform == "win32" or sys.platform.startswith("linux")):
        parser.error("Body and global-limit profiles require Linux or Windows for independent k6 RSS measurement")
    if args.profile == "body-budget" and args.body_matrix == "sizes" and args.body_max_mib < 256:
        parser.error("The size matrix requires the 256 MiB budget")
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
    if with_bodies:
        try:
            probe = fetch(BODY_STATUS)
            if not probe["spoolReady"]:
                raise RuntimeError("Nginx spool sampling is not ready")
            if checking_limits and (probe["spoolMode"] or probe["limits"]["config"] != LIMIT_CONFIG):
                raise RuntimeError("The fixed-limit suite requires the default global limits and streaming Nginx")
        except (OSError, KeyError) as error:
            raise RuntimeError("Start the lab with both compose.yml and body-compose.yml") from error

    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    output = ROOT / "results" / f"{stamp}-{args.profile}"
    output.mkdir(parents=True)
    body_results = []
    limit_results = []
    sse_results = []
    if checking_limits:
        def write_limits(status):
            report = {"status": status, "expected_limits": LIMIT_CONFIG, "stages": limit_results}
            (output / "global-limits.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        write_limits("incomplete")
    for profile, stage, overrides in stages(args):
        stage_name = f"{stamp}-{stage}"
        baseline_cancellations = scalar("ksapi_load_mock_cancelled_total")
        baseline_started = scalar("ksapi_load_mock_started_total")
        if not limit_results and not sse_results:
            wait_recovery(with_bodies=with_bodies)
        if scalar(GUARD) != 0:
            raise RuntimeError(f"Host has not recovered enough for {stage}")
        default_generation = {"rate": 250, "body-budget": 10000, "body-smoke": 1500}.get(profile, 5000)
        generation = args.generation_ms if args.generation_ms is not None else default_generation
        tuning = {
            "LOAD_PROFILE": profile, "LOAD_STAGE": stage_name, "LOAD_VUS": args.vus, "LOAD_CONTEXT": args.context,
            "LOAD_DURATION": args.duration or ("1h" if profile == "soak" else "2m"),
            "LOAD_GENERATION_MS": generation, "LOAD_RPS": args.rps,
            "LOAD_BACKGROUND": int(not args.no_background), "LOAD_MIXED": int(args.mixed),
            **overrides,
        }
        # Do not let inherited k6 overrides change the destination, scenarios or thresholds.
        env = {key: value for key, value in os.environ.items()
               if not key.startswith("K6_") and key.lower() not in ("http_proxy", "https_proxy", "all_proxy")
               and not (checking_limits and key.startswith(("LOAD_", "BODY_")))}
        env.update({key: str(value) for key, value in tuning.items()})
        command = ["k6", "run", "--quiet", "--summary-export", str(output / f"{stage}.json"),
                   "--log-output", f"file={output / (stage + '.log')}"]
        if not args.no_remote_write:
            command += ["-o", "experimental-prometheus-rw"]
            env.update(K6_PROMETHEUS_RW_SERVER_URL=f"{BASE}/__ksapi_load/prom/write",
                       K6_PROMETHEUS_RW_TREND_STATS="p(95),p(99),avg",
                       K6_PROMETHEUS_RW_STALE_MARKERS="true")
        if with_bodies:
            command += ["-o", f"json={output / (stage + '-k6.jsonl')}"]
        print(f"\n>>>> {stage_name}  {tuning}", flush=True)
        started = time.time()
        command.append(str(ROOT / "load.js"))
        if checking_limits:
            try:
                exit_code, body_report = run_body(command, env, output, stage)
            except (OSError, RuntimeError, ValueError) as error:
                limit_results.append({"stage": stage, "passed": False, "problems": [str(error)]})
                write_limits("failed")
                raise
        elif with_bodies:
            exit_code, body_report = run_body(command, env, output, stage)
        else:
            exit_code = subprocess.run(command, cwd=ROOT, env=env, check=False).returncode
        ended = time.time()
        record = {"stage": stage_name, "started_utc_unix": started, "ended_utc_unix": ended,
                  "exit_code": exit_code, "configuration": tuning}
        with (output / "stages.jsonl").open("a", encoding="utf-8") as file:
            file.write(json.dumps(record) + "\n")
        if exit_code and not with_bodies:
            raise RuntimeError(f"k6 stopped with code {exit_code} at {stage}. No higher stage was run. See {output}")
        try:
            report = measure_stage(started, ended)
        except (RuntimeError, ValueError, OSError) as error:
            if not with_bodies:
                raise
            report = {"error": str(error)}
        (output / f"{stage}-server.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        try:
            recovery = wait_recovery(with_bodies=with_bodies)
        except (RuntimeError, ValueError, OSError) as error:
            (output / f"{stage}-recovery.json").write_text(json.dumps({"error": str(error)}) + "\n", encoding="utf-8")
            if not with_bodies:
                raise
            recovery = {"error": str(error)}
        if with_bodies:
            (output / f"{stage}-recovery.json").write_text(json.dumps(recovery, indent=2) + "\n", encoding="utf-8")
        if checking_limits:
            try:
                mock_started = scalar("ksapi_load_mock_started_total") - baseline_started
                mock_cancelled = scalar("ksapi_load_mock_cancelled_total") - baseline_cancellations
                result = limit_result(stage, output, exit_code, body_report, report, recovery, mock_started, mock_cancelled)
            except (OSError, RuntimeError, ValueError) as error:
                result = {"stage": stage, "passed": False, "problems": [str(error)]}
            limit_results.append(result)
            write_limits("failed" if not result["passed"] else "passed" if stage == "mixed" else "incomplete")
            if not result["passed"]:
                raise RuntimeError(f"Global limit stage {stage} failed: {result['problems']}. See {output}")
            continue
        elif checking_sse:
            target = tuning["LOAD_SSE_TARGET_BYTES"]
            observed = body_report["samples"].get("proxiapp_proxy_sse_buffered_bytes", {}).get("max")
            cancelled = scalar("ksapi_load_mock_cancelled_total") - baseline_cancellations
            safety = body_report["safety"]
            problems = list(body_report["stop_reasons"])
            if exit_code or "error" in report or "error" in recovery:
                problems.append(f"k6={exit_code}; metrics={report.get('error')}; recovery={recovery.get('error')}")
            if observed != target:
                problems.append(f"Expected {target} concurrent SSE bytes, observed {observed}")
            if cancelled != tuning["LOAD_VUS"] or not safety["peak_generator_rss_bytes"]:
                problems.append("Missing upstream cancellations or k6 RSS measurements")
            if safety["min_available_bytes"] < body_report["baseline_host"]["floor"] + BODY_TRANSITION_MARGIN:
                problems.append("Not enough host RAM headroom")
            if body_report["samples"].get("host_cpu_percent", {}).get("max", 100) >= 85:
                problems.append("Not enough sustained host CPU headroom")
            if body_report["samples"].get("proxiapp_nodejs_eventloop_lag_p99_seconds", {}).get("max", 1) >= 0.2:
                problems.append("Event Loop p99 reached 200 ms or telemetry was missing")
            sse_results.append({"stage": stage, "target_bytes": target, "observed_bytes": observed, "mock_cancelled": cancelled,
                                "passed": not problems, "problems": problems, "safety": safety,
                                "api_memory_peak": (body_report["last_probe"] or {}).get("memoryPeak"), "recovery": recovery})
            (output / "sse-series.json").write_text(json.dumps(sse_results, indent=2) + "\n", encoding="utf-8")
            if problems:
                raise RuntimeError(f"SSE stage failed: {problems}. See {output}")
            continue
        elif with_bodies:
            probe = body_report["last_probe"]
            problems = list(body_report["stop_reasons"])
            if exit_code:
                problems.append(f"k6 exit code {exit_code}")
            if "error" in recovery:
                problems.append(f"Recovery failed: {recovery['error']}")
            k6_summary = output / f"{stage}.json"
            thresholds = []
            if k6_summary.exists():
                metrics = json.loads(k6_summary.read_text(encoding="utf-8")).get("metrics", {})
                thresholds = [f"{name}: {check}" for name, metric in metrics.items()
                              for check, breached in metric.get("thresholds", {}).items() if breached]
            if (not probe or probe["peak"]["complete_bytes"] < tuning["LOAD_BODY_TARGET_BYTES"]
                or not probe["phaseVisits"]["upstream_response"]
                or (probe["spoolMode"] and (not probe["peak"]["spool_bytes"] or not probe["totals"]["linked_requests"]))
                or probe["peak"]["largest_complete_body_bytes"] != tuning["LOAD_BODY_BYTES"]):
                problems.append("Measured load or stage coverage was insufficient")
            if profile == "body-smoke" and probe and probe["peak"]["unique_bytes"] != tuning["LOAD_BODY_BYTES"]:
                problems.append("The single-VU probe did not count exactly one unique body")
            safety = body_report["safety"]
            if not safety["peak_generator_rss_bytes"]:
                problems.append("No k6 RSS measurements were collected")
            memory_margin = safety["min_available_bytes"] - body_report["baseline_host"]["floor"]
            cpu = body_report["samples"].get("host_cpu_percent", {}).get("max")
            loop_p99 = body_report["samples"].get("proxiapp_nodejs_eventloop_lag_p99_seconds", {}).get("max")
            margin_issues = []
            if memory_margin < BODY_TRANSITION_MARGIN:
                margin_issues.append("memory reserve below transition margin")
            if cpu is None or cpu >= 85:
                margin_issues.append("less than 15% sustained host CPU headroom or missing CPU data")
            if loop_p99 is None or loop_p99 >= 0.2:
                margin_issues.append("Event Loop p99 reached 200 ms or was unavailable")
            has_margin = not margin_issues
            body_results.append({"stage": stage, "target_bytes": tuning["LOAD_BODY_TARGET_BYTES"],
                                 "verified": not problems, "has_margin": has_margin, "problems": problems,
                                 "threshold_failures": thresholds, "margin_issues": margin_issues,
                                 "observed_bytes": probe["peak"]["complete_bytes"] if probe else None,
                                 "api_rss_per_body_byte": body_report.get("incremental_api_rss_per_body_byte"),
                                 "host_cpu_30s_peak_percent": cpu, "event_loop_p99_peak_seconds": loop_p99})
            (output / "body-series.json").write_text(json.dumps({
                "highest_verified_bytes": max((row["target_bytes"] for row in body_results if row["verified"]), default=None),
                "highest_verified_with_memory_margin_bytes": max(
                    (row["target_bytes"] for row in body_results if row["verified"] and row["has_margin"]), default=None),
                "stages": body_results,
            }, indent=2) + "\n", encoding="utf-8")
            if problems or not has_margin:
                raise RuntimeError(f"Body stage {stage} stopped the series: {problems + margin_issues}. See {output}")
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
