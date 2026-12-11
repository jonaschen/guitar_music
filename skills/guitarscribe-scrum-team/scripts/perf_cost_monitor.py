#!/usr/bin/env python3
"""Read-only Performance & Google Cloud Cost Telemetry Monitor for GuitarScribe.

Architecture & SOLID separation:
- RouteTelemetryAnalyzer: pure HTTP log normalization (redacting job/revision IDs) and
  route-level latency (p50/p95/max) + egress share computation.
- UsageEfficiencyAnalyzer: pure analysis of control/usage.json rolling sessions,
  2-hour cap-hit ratio, and variable VM compute + IPv4 USD estimates.
- StorageFootprintAnalyzer: pure analysis of GCS backups vs releases, unreferenced cold
  release tarballs, GCE persistent disk baseline, and Artifact Registry free-tier usage.
- OptimizationAdvisor: Open-Closed rule list generating quantified cost/latency actions.
- GcpTelemetryCollector (`inspect_perf_cost`): Dependency-Inverted read-only adapter that
  never wakes/stops the VM and never reads or outputs credentials, song names, or job IDs.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re
import subprocess
from typing import Any, Callable
from urllib.parse import urlsplit


# Public asia-east1 on-demand list-price reference constants (USD, estimate only):
E2_STANDARD_2_USD_PER_HOUR = 0.0776
EPHEMERAL_IPV4_USD_PER_HOUR = 0.0050
PD_STANDARD_USD_PER_GIB_MONTH = 0.0480
GCS_STANDARD_USD_PER_GIB_MONTH = 0.0230
ARTIFACT_REGISTRY_FREE_TIER_BYTES = 500 * 1024 * 1024
COLD_RELEASE_MIN_BYTES = 50 * 1024 * 1024
SLOW_NON_AUDIO_P95_MS = 450.0

_JOB_PATH_RE = re.compile(r"^(/backend(?:/api/v[0-9]+)?/jobs/)([^/]+)(/.*)?$")
_REVISION_PATH_RE = re.compile(r"^(/backend(?:/api/v[0-9]+)?/revisions/)([^/]+)(/.*)?$")
_LATENCY_RE = re.compile(r"^([0-9]+(?:\.[0-9]+)?)s$")


def command_json(args: list[str]) -> dict[str, Any]:
    """Execute a read-only gcloud command and parse JSON without leaking stderr."""
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=60, check=False)
        if result.returncode != 0:
            return {
                "ok": False,
                "exit_code": result.returncode,
                "error": "Command failed; inspect local gcloud auth/permissions separately.",
            }
        payload = result.stdout.strip()
        return {"ok": True, "data": json.loads(payload) if payload else []}
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        return {"ok": False, "error": type(exc).__name__}


def normalize_route(url: str) -> str:
    """Strip origin/query and redact dynamic job or revision identifiers."""
    path = urlsplit(url).path or "/"
    job_match = _JOB_PATH_RE.match(path)
    if job_match:
        suffix = job_match.group(3) or ""
        return f"{job_match.group(1)}:job_id{suffix}"
    rev_match = _REVISION_PATH_RE.match(path)
    if rev_match:
        suffix = rev_match.group(3) or ""
        return f"{rev_match.group(1)}:revision_id{suffix}"
    return path


def _safe_int(value: Any, default: int = 0) -> int:
    if value is None or isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    text = str(value).strip()
    if not text or text.lower() == "none":
        return default
    try:
        return int(text)
    except ValueError:
        return default


def _parse_latency_ms(raw: Any) -> float | None:
    if not isinstance(raw, str):
        return None
    match = _LATENCY_RE.match(raw.strip())
    if not match:
        return None
    return float(match.group(1)) * 1000.0


def _percentile(sorted_values: list[float], quantile: float) -> float:
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return sorted_values[0]
    idx = max(0, min(len(sorted_values) - 1, math.ceil(quantile * len(sorted_values)) - 1))
    return sorted_values[idx]


def _is_audio_route(route: str) -> bool:
    return route.endswith("/audio")


def analyze_http_logs(entries: list[dict[str, Any]]) -> dict[str, Any]:
    status_classes = {"2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, "other": 0}
    route_buckets: dict[str, dict[str, Any]] = {}
    total_egress_bytes = 0
    audio_egress_bytes = 0
    range_206_audio_requests = 0

    for entry in entries:
        req = entry.get("httpRequest") or {}
        url = req.get("requestUrl") or ""
        if not url:
            continue
        route = normalize_route(url)
        status = _safe_int(req.get("status"))
        if 200 <= status < 300:
            status_classes["2xx"] += 1
        elif 300 <= status < 400:
            status_classes["3xx"] += 1
        elif 400 <= status < 500:
            status_classes["4xx"] += 1
        elif 500 <= status < 600:
            status_classes["5xx"] += 1
        else:
            status_classes["other"] += 1

        resp_bytes = _safe_int(req.get("responseSize"))
        total_egress_bytes += resp_bytes
        if _is_audio_route(route):
            audio_egress_bytes += resp_bytes
            if status == 206:
                range_206_audio_requests += 1

        bucket = route_buckets.setdefault(
            route,
            {"count": 0, "bytes": 0, "latencies_ms": [], "errors_5xx": 0, "status_206": 0},
        )
        bucket["count"] += 1
        bucket["bytes"] += resp_bytes
        if 500 <= status < 600:
            bucket["errors_5xx"] += 1
        if status == 206:
            bucket["status_206"] += 1
        latency_ms = _parse_latency_ms(req.get("latency"))
        if latency_ms is not None:
            bucket["latencies_ms"].append(latency_ms)

    routes_out: list[dict[str, Any]] = []
    slow_non_audio_routes: list[str] = []
    for route, bucket in route_buckets.items():
        lats = sorted(bucket["latencies_ms"])
        p50 = round(_percentile(lats, 0.50), 1)
        p95 = round(_percentile(lats, 0.95), 1)
        max_ms = round(lats[-1], 1) if lats else 0.0
        if not _is_audio_route(route) and route != "/cloud/wake" and p95 >= SLOW_NON_AUDIO_P95_MS:
            slow_non_audio_routes.append(route)
        routes_out.append(
            {
                "route": route,
                "count": bucket["count"],
                "egress_bytes": bucket["bytes"],
                "p50_ms": p50,
                "p95_ms": p95,
                "max_ms": max_ms,
                "errors_5xx": bucket["errors_5xx"],
                "status_206": bucket["status_206"],
            }
        )

    routes_out.sort(key=lambda r: (r["egress_bytes"], r["p95_ms"]), reverse=True)
    slow_non_audio_routes.sort()
    total_requests = sum(status_classes.values())
    return {
        "total_requests": total_requests,
        "status_classes": status_classes,
        "total_egress_bytes": total_egress_bytes,
        "audio_egress_bytes": audio_egress_bytes,
        "audio_egress_share": round(audio_egress_bytes / total_egress_bytes, 4)
        if total_egress_bytes
        else 0.0,
        "range_206_audio_requests": range_206_audio_requests,
        "slow_non_audio_routes": slow_non_audio_routes,
        "routes": routes_out,
    }


def analyze_usage_ledger(
    ledger: dict[str, Any],
    monthly_limit_hours: float = 20.0,
    window_days: int = 31,
    max_session_seconds: int = 7200,
) -> dict[str, Any]:
    runs = ledger.get("entries") if isinstance(ledger.get("entries"), list) else (ledger.get("runs") or [])
    settled = [r for r in runs if r.get("state") == "settled"]
    active = [r for r in runs if r.get("state") != "settled"]

    settled_seconds = sum(_safe_int(r.get("charged_seconds")) for r in settled)
    active_reserved_seconds = sum(_safe_int(r.get("reserved_seconds")) for r in active)
    cap_threshold = max(60, max_session_seconds - 60)
    cap_hit = [r for r in settled if _safe_int(r.get("charged_seconds")) >= cap_threshold]
    settled_hours = settled_seconds / 3600.0
    accounted_hours = (settled_seconds + active_reserved_seconds) / 3600.0
    hourly_rate = E2_STANDARD_2_USD_PER_HOUR + EPHEMERAL_IPV4_USD_PER_HOUR

    return {
        "window_days": window_days,
        "monthly_limit_hours": monthly_limit_hours,
        "settled_sessions": len(settled),
        "active_unsettled_sessions": len(active),
        "settled_charged_seconds": settled_seconds,
        "settled_charged_hours": round(settled_hours, 2),
        "active_reserved_seconds": active_reserved_seconds,
        "remaining_budget_hours": round(max(0.0, monthly_limit_hours - accounted_hours), 2),
        "cap_hit_sessions": len(cap_hit),
        "cap_hit_ratio": round(len(cap_hit) / len(settled), 4) if settled else 0.0,
        "cost_estimate_usd": {
            "estimate_only": True,
            "vm_plus_ipv4_hourly_usd": round(hourly_rate, 4),
            "settled_compute_usd": round(settled_hours * hourly_rate, 2),
        },
    }


def analyze_storage_footprint(
    objects: list[dict[str, Any]],
    active_bootstrap_release: str | None,
    declared_app_release: str | None,
    previous_app_release: str | None,
    disk_gib: float,
    artifact_registry_bytes: int,
) -> dict[str, Any]:
    backups_bytes = 0
    releases_bytes = 0
    other_bytes = 0
    by_release: dict[str, int] = {}

    for obj in objects:
        name = str(obj.get("name") or "")
        size = _safe_int(obj.get("size"))
        if name.startswith("backups/"):
            backups_bytes += size
        elif name.startswith("releases/"):
            releases_bytes += size
            parts = name.split("/")
            if len(parts) >= 2:
                rel_key = f"releases/{parts[1]}"
                by_release[rel_key] = by_release.get(rel_key, 0) + size
        else:
            other_bytes += size

    protected_releases = {
        r for r in (active_bootstrap_release, declared_app_release, previous_app_release) if r
    }
    reclaimable = [
        {"release": rel, "bytes": size}
        for rel, size in sorted(by_release.items())
        if rel not in protected_releases and size >= COLD_RELEASE_MIN_BYTES
    ]
    reclaimable_bytes = sum(item["bytes"] for item in reclaimable)
    total_bucket_bytes = backups_bytes + releases_bytes + other_bytes

    bucket_gib = total_bucket_bytes / (1024**3)
    disk_monthly_usd = disk_gib * PD_STANDARD_USD_PER_GIB_MONTH
    gcs_monthly_usd = bucket_gib * GCS_STANDARD_USD_PER_GIB_MONTH

    return {
        "total_bucket_bytes": total_bucket_bytes,
        "backups_bytes": backups_bytes,
        "releases_bytes": releases_bytes,
        "other_bytes": other_bytes,
        "protected_releases": sorted(protected_releases),
        "reclaimable_unreferenced_releases": reclaimable,
        "reclaimable_unreferenced_bytes": reclaimable_bytes,
        "gce_boot_disk_gib": disk_gib,
        "artifact_registry_bytes": artifact_registry_bytes,
        "artifact_registry_free_tier_ratio": round(
            artifact_registry_bytes / ARTIFACT_REGISTRY_FREE_TIER_BYTES, 4
        ),
        "standing_monthly_estimate_usd": {
            "estimate_only": True,
            "gce_pd_standard_usd": round(disk_monthly_usd, 2),
            "gcs_standard_usd": round(gcs_monthly_usd, 2),
            "total_fixed_storage_usd": round(disk_monthly_usd + gcs_monthly_usd, 2),
        },
    }


RecommendationRule = Callable[[dict[str, Any], dict[str, Any], dict[str, Any]], dict[str, Any] | None]


def _rule_idle_vm_sessions(
    usage: dict[str, Any], _storage: dict[str, Any], _http: dict[str, Any]
) -> dict[str, Any] | None:
    if usage.get("cap_hit_sessions", 0) <= 0:
        return None
    return {
        "id": "OPT-VM-IDLE-STOP",
        "category": "compute_cost",
        "priority": "high",
        "summary": (
            f"{usage['cap_hit_sessions']}/{usage['settled_sessions']} settled sessions ran until the "
            "2-hour hard cap. Add an explicit 'POST /cloud/stop' rest button and interaction-aware "
            "idle heartbeats to cut 25%-40% of idle VM runtime."
        ),
    }


def _rule_unreferenced_releases(
    _usage: dict[str, Any], storage: dict[str, Any], _http: dict[str, Any]
) -> dict[str, Any] | None:
    reclaimable_bytes = storage.get("reclaimable_unreferenced_bytes", 0)
    if reclaimable_bytes <= 0:
        return None
    gib = reclaimable_bytes / (1024**3)
    names = ", ".join(r["release"] for r in storage["reclaimable_unreferenced_releases"])
    return {
        "id": "OPT-GCS-COLD-RELEASES",
        "category": "storage_cost",
        "priority": "medium",
        "summary": (
            f"Unreferenced cold release objects ({names}) occupy {gib:.2f} GiB. "
            "After PO approval, deleting unreferenced duplicates trims GCS bucket storage immediately."
        ),
    }


def _rule_slow_json_apis(
    _usage: dict[str, Any], _storage: dict[str, Any], http: dict[str, Any]
) -> dict[str, Any] | None:
    slow = http.get("slow_non_audio_routes") or []
    if not slow:
        return None
    return {
        "id": "OPT-API-SHA256-CACHE",
        "category": "latency_and_disk_io",
        "priority": "high",
        "summary": (
            f"Non-audio JSON routes exceed {SLOW_NON_AUDIO_P95_MS:.0f} ms p95 ({', '.join(slow)}). "
            "Cache audio SHA-256 by file stat tuple (ino, size, mtime_ns, ctime_ns) and index library reads."
        ),
    }


def _rule_whole_song_audio_egress(
    _usage: dict[str, Any], _storage: dict[str, Any], http: dict[str, Any]
) -> dict[str, Any] | None:
    root_bytes = sum(
        r["egress_bytes"]
        for r in (http.get("routes") or [])
        if str(r.get("route") or "").endswith("/root-practice/audio")
    )
    if root_bytes < 20 * 1024 * 1024:
        return None
    mb = root_bytes / (1024 * 1024)
    return {
        "id": "OPT-AUDIO-LOWBAND-STREAM",
        "category": "egress_and_ux_latency",
        "priority": "medium",
        "summary": (
            f"Whole-song /root-practice/audio transferred {mb:.1f} MiB. "
            "Serving a downsampled low-band stream or Range-sliced chunks can cut whole-song egress by ~90%."
        ),
    }


DEFAULT_RULES: tuple[RecommendationRule, ...] = (
    _rule_idle_vm_sessions,
    _rule_slow_json_apis,
    _rule_unreferenced_releases,
    _rule_whole_song_audio_egress,
)


def build_recommendations(
    usage: dict[str, Any],
    storage: dict[str, Any],
    http: dict[str, Any],
    rules: tuple[RecommendationRule, ...] = DEFAULT_RULES,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for rule in rules:
        rec = rule(usage, storage, http)
        if rec is not None:
            items.append(rec)
    return items


def inspect_perf_cost(
    repo: Path,
    runner: Callable[[list[str]], dict[str, Any]] = command_json,
    log_limit: int = 400,
) -> dict[str, Any]:
    repo = Path(repo).resolve()
    config_path = repo / "guitarscribe" / "infra" / "on_demand" / "deployment.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    expected_origin = (
        f"https://{config['service']}-{config['project_number']}.{config['region']}.run.app"
    )
    if config.get("url") != expected_origin or config.get("project_number") != "324350766154":
        raise ValueError("Unexpected deployment.json origin or project_number")

    project_flag = f"--project={config['project_id']}"
    common_flags = [project_flag, "--quiet", "--verbosity=error"]

    vm_res = runner(
        [
            "gcloud",
            "compute",
            "instances",
            "describe",
            config["instance"],
            f"--zone={config['zone']}",
            *common_flags,
            "--format=json(status,machineType,disks[].diskSizeGb,metadata.items)",
        ]
    )
    gateway_res = runner(
        [
            "gcloud",
            "run",
            "services",
            "describe",
            config["service"],
            f"--region={config['region']}",
            *common_flags,
            "--format=json(status.latestReadyRevisionName,spec.template.metadata.annotations,spec.template.spec.containers[].resources.limits)",
        ]
    )
    ledger_res = runner(
        [
            "gcloud",
            "storage",
            "cat",
            f"gs://{config['bucket']}/control/usage.json",
            *common_flags,
        ]
    )
    storage_res = runner(
        [
            "gcloud",
            "storage",
            "ls",
            "--recursive",
            "--json",
            f"gs://{config['bucket']}/**",
            *common_flags,
        ]
    )
    ar_repo = (
        f"{config['region']}-docker.pkg.dev/{config['project_id']}/"
        f"{config.get('artifact_repository', 'guitarscribe')}"
    )
    ar_res = runner(
        [
            "gcloud",
            "artifacts",
            "docker",
            "images",
            "list",
            ar_repo,
            *common_flags,
            "--format=json",
        ]
    )
    logs_res = runner(
        [
            "gcloud",
            "logging",
            "read",
            (
                f'resource.type="cloud_run_revision" AND '
                f'resource.labels.service_name="{config["service"]}" AND '
                f'httpRequest.requestUrl!=""'
            ),
            *common_flags,
            f"--limit={int(log_limit)}",
            "--format=json",
        ]
    )

    active_bootstrap_release = None
    disk_gib = 0.0
    vm_summary: dict[str, Any] = {"ok": vm_res.get("ok", False)}
    if vm_res.get("ok"):
        vm_data = vm_res["data"]
        disks = vm_data.get("disks") or []
        disk_gib = sum(float(d.get("diskSizeGb") or 0) for d in disks)
        for item in (vm_data.get("metadata") or {}).get("items") or []:
            if item.get("key") == "guitarscribe-release":
                active_bootstrap_release = item.get("value")
        vm_summary = {
            "ok": True,
            "status": vm_data.get("status"),
            "machine_type": str(vm_data.get("machineType") or "").split("/")[-1],
            "boot_disk_gib": disk_gib,
            "bootstrap_release": active_bootstrap_release,
        }

    gateway_summary: dict[str, Any] = {"ok": gateway_res.get("ok", False)}
    if gateway_res.get("ok"):
        gw_data = gateway_res["data"]
        tpl = (gw_data.get("spec") or {}).get("template") or {}
        annotations = (tpl.get("metadata") or {}).get("annotations") or {}
        containers = (tpl.get("spec") or {}).get("containers") or [{}]
        limits = (containers[0].get("resources") or {}).get("limits") or {}
        gateway_summary = {
            "ok": True,
            "latest_ready_revision": (gw_data.get("status") or {}).get("latestReadyRevisionName"),
            "limits": limits,
            "cpu_throttling": annotations.get("run.googleapis.com/cpu-throttling"),
            "max_scale": annotations.get("autoscaling.knative.dev/maxScale"),
        }

    usage_summary = (
        analyze_usage_ledger(
            ledger_res["data"],
            monthly_limit_hours=float(config.get("monthly_limit_hours", 20)),
        )
        if ledger_res.get("ok") and isinstance(ledger_res.get("data"), dict)
        else {"ok": False}
    )

    ar_bytes = 0
    if ar_res.get("ok") and isinstance(ar_res.get("data"), list):
        for row in ar_res["data"]:
            meta = row.get("metadata") if isinstance(row.get("metadata"), dict) else row
            ar_bytes += _safe_int(meta.get("imageSizeBytes") or row.get("imageSizeBytes"))

    object_rows: list[dict[str, Any]] = []
    if storage_res.get("ok") and isinstance(storage_res.get("data"), list):
        for item in storage_res["data"]:
            if item.get("type") == "cloud_object":
                md = item.get("metadata") or {}
                object_rows.append({"name": md.get("name"), "size": _safe_int(md.get("size"))})

    storage_summary = analyze_storage_footprint(
        objects=object_rows,
        active_bootstrap_release=active_bootstrap_release,
        declared_app_release=config.get("app_release"),
        previous_app_release=config.get("previous_app_release"),
        disk_gib=disk_gib,
        artifact_registry_bytes=ar_bytes,
    )

    http_summary = (
        analyze_http_logs(logs_res["data"])
        if logs_res.get("ok") and isinstance(logs_res.get("data"), list)
        else {"total_requests": 0, "routes": [], "slow_non_audio_routes": []}
    )

    recommendations = build_recommendations(usage_summary, storage_summary, http_summary)

    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "project": config["project_id"],
        "automatic_wake": False,
        "monthly_target_twd": config.get("monthly_target_twd"),
        "vm": vm_summary,
        "gateway": gateway_summary,
        "usage": usage_summary,
        "storage": storage_summary,
        "http_telemetry": http_summary,
        "recommendations": recommendations,
        "notes": [
            "All cost figures are list-price USD estimates; actual TWD billing requires Cloud Billing console review.",
            "This read-only monitor never wakes, stops, or mutates the VM, Cloud Run, or GCS buckets.",
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--repo",
        type=Path,
        default=Path(__file__).resolve().parents[3],
        help="Path to the music_analysis repository root",
    )
    parser.add_argument(
        "--log-limit",
        type=int,
        default=400,
        help="Maximum recent Cloud Run HTTP request log entries to sample",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="Optional local JSON report output path (0600 permissions)",
    )
    args = parser.parse_args()
    report = inspect_perf_cost(args.repo, log_limit=args.log_limit)
    rendered = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered, encoding="utf-8")
        args.output.chmod(0o600)
    print(rendered, end="")


if __name__ == "__main__":
    main()
