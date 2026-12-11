import json
from pathlib import Path
import tempfile
import unittest

from perf_cost_monitor import (
    analyze_http_logs,
    analyze_storage_footprint,
    analyze_usage_ledger,
    inspect_perf_cost,
    normalize_route,
)


class PerfCostMonitorTests(unittest.TestCase):
    def test_normalize_route_redacts_job_ids_and_query_strings(self):
        self.assertEqual(
            normalize_route(
                "https://guitarscribe-324350766154.asia-east1.run.app"
                "/backend/jobs/442e9e2faa2e485ea8ac66842ece303e/song-structure/audio?v=3"
            ),
            "/backend/jobs/:job_id/song-structure/audio",
        )
        self.assertEqual(
            normalize_route(
                "https://guitarscribe-324350766154.asia-east1.run.app"
                "/backend/api/v1/jobs/442e9e2faa2e485ea8ac66842ece303e/chord-practice"
            ),
            "/backend/api/v1/jobs/:job_id/chord-practice",
        )
        self.assertEqual(
            normalize_route(
                "https://guitarscribe-324350766154.asia-east1.run.app/backend/cloud/library"
            ),
            "/backend/cloud/library",
        )

    def test_analyze_http_logs_computes_percentiles_egress_and_slow_json_routes(self):
        entries = [
            {
                "httpRequest": {
                    "requestMethod": "GET",
                    "requestUrl": "https://example.run.app/backend/jobs/abc12345def67890/chord-practice",
                    "status": 200,
                    "responseSize": "4200",
                    "latency": "0.610s",
                }
            },
            {
                "httpRequest": {
                    "requestMethod": "PUT",
                    "requestUrl": "https://example.run.app/backend/jobs/abc12345def67890/chord-practice",
                    "status": 200,
                    "responseSize": "4300",
                    "latency": "0.880s",
                }
            },
            {
                "httpRequest": {
                    "requestMethod": "GET",
                    "requestUrl": "https://example.run.app/backend/jobs/abc12345def67890/root-practice/audio",
                    "status": 200,
                    "responseSize": str(50 * 1024 * 1024),
                    "latency": "6.500s",
                }
            },
            {
                "httpRequest": {
                    "requestMethod": "GET",
                    "requestUrl": "https://example.run.app/backend/jobs/abc12345def67890/song-structure/audio",
                    "status": 206,
                    "responseSize": str(1400 * 1024),
                    "latency": "0.180s",
                }
            },
        ]

        summary = analyze_http_logs(entries)
        self.assertEqual(summary["total_requests"], 4)
        self.assertEqual(summary["status_classes"]["2xx"], 4)
        self.assertEqual(summary["status_classes"]["5xx"], 0)
        self.assertGreater(summary["audio_egress_share"], 0.99)
        self.assertEqual(summary["range_206_audio_requests"], 1)

        by_route = {row["route"]: row for row in summary["routes"]}
        chord_row = by_route["/backend/jobs/:job_id/chord-practice"]
        self.assertEqual(chord_row["count"], 2)
        self.assertAlmostEqual(chord_row["max_ms"], 880.0, places=1)
        self.assertIn(
            "/backend/jobs/:job_id/chord-practice",
            summary["slow_non_audio_routes"],
        )

    def test_analyze_usage_ledger_flags_cap_hit_idle_waste(self):
        ledger = {
            "schema_version": 1,
            "entries": [
                {
                    "id": "r1",
                    "reserved_at": 1796810400.0,
                    "reserved_seconds": 7260,
                    "charged_seconds": 7243,
                    "state": "settled",
                },
                {
                    "id": "r2",
                    "reserved_at": 1796896800.0,
                    "reserved_seconds": 7260,
                    "charged_seconds": 7245,
                    "state": "settled",
                },
                {
                    "id": "r3",
                    "reserved_at": 1796983200.0,
                    "reserved_seconds": 7260,
                    "charged_seconds": 1800,
                    "state": "settled",
                },
                {
                    "id": "r4",
                    "reserved_at": 1796992596.0,
                    "reserved_seconds": 7260,
                    "state": "observed",
                },
            ],
        }

        usage = analyze_usage_ledger(
            ledger,
            monthly_limit_hours=20,
            window_days=31,
            max_session_seconds=7200,
        )
        self.assertEqual(usage["settled_sessions"], 3)
        self.assertEqual(usage["active_unsettled_sessions"], 1)
        self.assertEqual(usage["settled_charged_seconds"], 7243 + 7245 + 1800)
        self.assertEqual(usage["cap_hit_sessions"], 2)
        self.assertAlmostEqual(usage["cap_hit_ratio"], 2 / 3, places=3)
        self.assertTrue(usage["cost_estimate_usd"]["estimate_only"])

    def test_analyze_storage_footprint_detects_unreferenced_large_releases(self):
        objects = [
            {"name": "backups/blobs/aa", "size": 500_000_000},
            {"name": "backups/manifests/m1.json", "size": 20_000},
            {"name": "releases/2026-11-20-v2/personal-work.tar.gz", "size": 1_350_000_000},
            {"name": "releases/2026-11-20-v2/runtime.tar.gz", "size": 780_000_000},
            {"name": "releases/2026-11-20-v3/personal-work.tar.gz", "size": 1_350_000_000},
            {"name": "releases/2026-11-20-v3/runtime.tar.gz", "size": 780_000_000},
            {"name": "releases/2026-12-10-v1/app.tar.gz", "size": 2_000_000},
            {"name": "releases/2026-11-20-v9/app.tar.gz", "size": 2_000_000},
        ]
        storage = analyze_storage_footprint(
            objects=objects,
            active_bootstrap_release="releases/2026-11-20-v3",
            declared_app_release="releases/2026-12-10-v1",
            previous_app_release="releases/2026-11-20-v9",
            disk_gib=40,
            artifact_registry_bytes=182_000_000,
        )
        self.assertEqual(storage["backups_bytes"], 500_020_000)
        self.assertEqual(
            storage["reclaimable_unreferenced_releases"],
            [
                {
                    "release": "releases/2026-11-20-v2",
                    "bytes": 2_130_000_000,
                }
            ],
        )
        self.assertLess(storage["artifact_registry_free_tier_ratio"], 0.5)

    def test_inspect_perf_cost_uses_injected_read_only_runner_and_emits_no_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            deploy_dir = repo / "guitarscribe" / "infra" / "on_demand"
            deploy_dir.mkdir(parents=True)
            (deploy_dir / "deployment.json").write_text(
                json.dumps(
                    {
                        "project_id": "hanana-491223",
                        "project_number": "324350766154",
                        "region": "asia-east1",
                        "zone": "asia-east1-b",
                        "service": "guitarscribe",
                        "instance": "guitarscribe-personal",
                        "bucket": "hanana-491223-guitarscribe-private",
                        "artifact_repository": "guitarscribe",
                        "url": "https://guitarscribe-324350766154.asia-east1.run.app",
                        "app_release": "releases/2026-12-10-v1",
                        "previous_app_release": "releases/2026-11-20-v9",
                        "monthly_limit_hours": 20,
                        "monthly_target_twd": 200,
                    }
                ),
                encoding="utf-8",
            )
            secret_dir = repo / "guitarscribe" / "output" / "cloud-control"
            secret_dir.mkdir(parents=True)
            (secret_dir / "access.json").write_text(
                '{"username":"jonas","password":"TOP_SECRET_PASSWORD_123"}',
                encoding="utf-8",
            )

            calls = []

            def fake_runner(cmd: list[str]):
                calls.append(cmd)
                joined = " ".join(cmd)
                if "compute instances describe" in joined:
                    return {
                        "ok": True,
                        "data": {
                            "status": "TERMINATED",
                            "machineType": "zones/asia-east1-b/machineTypes/e2-standard-2",
                            "disks": [{"diskSizeGb": "40"}],
                            "metadata": {
                                "items": [
                                    {"key": "guitarscribe-release", "value": "releases/2026-11-20-v3"},
                                    {"key": "unrelated-key", "value": "SHOULD_NOT_BE_EMITTED"},
                                ]
                            },
                        },
                    }
                if "run services describe" in joined:
                    return {
                        "ok": True,
                        "data": {
                            "status": {"latestReadyRevisionName": "guitarscribe-00006-r4s"},
                            "spec": {
                                "template": {
                                    "metadata": {
                                        "annotations": {
                                            "autoscaling.knative.dev/maxScale": "3",
                                            "run.googleapis.com/cpu-throttling": "true",
                                        }
                                    },
                                    "spec": {
                                        "containers": [
                                            {
                                                "resources": {
                                                    "limits": {"cpu": "1000m", "memory": "1Gi"}
                                                }
                                            }
                                        ]
                                    },
                                }
                            },
                        },
                    }
                if "storage cat" in joined:
                    return {
                        "ok": True,
                        "data": {
                            "schema_version": 1,
                            "entries": [
                                {
                                    "id": "r1",
                                    "reserved_seconds": 7260,
                                    "charged_seconds": 7243,
                                    "state": "settled",
                                }
                            ],
                        },
                    }
                if "storage ls" in joined:
                    return {
                        "ok": True,
                        "data": [
                            {
                                "type": "cloud_object",
                                "metadata": {
                                    "name": "releases/2026-11-20-v2/personal-work.tar.gz",
                                    "size": "2130000000",
                                },
                            },
                            {
                                "type": "cloud_object",
                                "metadata": {
                                    "name": "backups/blobs/a1",
                                    "size": "1600000000",
                                },
                            },
                        ],
                    }
                if "artifacts docker images list" in joined:
                    return {
                        "ok": True,
                        "data": [
                            {"package": "gateway", "imageSizeBytes": "60000000"},
                            {"package": "gateway", "imageSizeBytes": "61000000"},
                            {"package": "gateway", "imageSizeBytes": "None"},
                        ],
                    }
                if "logging read" in joined:
                    return {
                        "ok": True,
                        "data": [
                            {
                                "httpRequest": {
                                    "requestMethod": "GET",
                                    "requestUrl": "https://guitarscribe-324350766154.asia-east1.run.app/backend/api/v1/jobs/442e9e2faa2e485ea8ac66842ece303e/song-structure",
                                    "status": 200,
                                    "responseSize": "3500",
                                    "latency": "0.750s",
                                }
                            }
                        ],
                    }
                raise AssertionError(f"Unexpected command: {joined}")

            report = inspect_perf_cost(repo, runner=fake_runner, log_limit=50)
            serialized = json.dumps(report)
            self.assertNotIn("TOP_SECRET_PASSWORD_123", serialized)
            self.assertNotIn("SHOULD_NOT_BE_EMITTED", serialized)
            self.assertNotIn("442e9e2faa2e485ea8ac66842ece303e", serialized)
            self.assertTrue(report["automatic_wake"] is False)
            self.assertGreaterEqual(len(report["recommendations"]), 2)


if __name__ == "__main__":
    unittest.main()
