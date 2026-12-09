"""TDD tests for GuitarScribe Scrum Team preflight & safety inspector."""
import importlib.util
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest


SCRIPT_PATH = Path(__file__).with_name("scrum_preflight.py")


def load_preflight_module():
    if not SCRIPT_PATH.is_file():
        raise FileNotFoundError(f"Missing implementation: {SCRIPT_PATH}")
    spec = importlib.util.spec_from_file_location("scrum_preflight", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ScrumPreflightTests(unittest.TestCase):
    def _init_fake_repo(self, root: Path) -> None:
        subprocess.run(["git", "init", "-q"], cwd=root, check=True)
        subprocess.run(["git", "config", "user.email", "dev@example.com"], cwd=root, check=True)
        subprocess.run(["git", "config", "user.name", "Scrum Dev"], cwd=root, check=True)

        deploy_dir = root / "guitarscribe/infra/on_demand"
        deploy_dir.mkdir(parents=True)
        (deploy_dir / "deployment.json").write_text(
            json.dumps(
                {
                    "project_id": "hanana-491223",
                    "app_release": "releases/2026-11-23-v9",
                    "app_commit": "1de9ee21255a560138b250fa0ec97aff81e444fc",
                    "keep_songs": True,
                }
            ),
            encoding="utf-8",
        )

        handoff_dir = root / "guitarscribe/docs"
        handoff_dir.mkdir(parents=True)
        (handoff_dir / "MAINTENANCE_HANDOFF.md").write_text("# Handoff\n", encoding="utf-8")

        subprocess.run(["git", "add", "guitarscribe/infra/on_demand/deployment.json", "guitarscribe/docs/MAINTENANCE_HANDOFF.md"], cwd=root, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "initial"], cwd=root, check=True)

    def test_clean_repo_reports_deployment_and_passes_staged_secret_gate(self):
        preflight = load_preflight_module()
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._init_fake_repo(root)
            report = preflight.inspect_workspace(root)

            self.assertTrue(report["git"]["is_repo"])
            self.assertEqual(report["git"]["staged_files"], [])
            self.assertTrue(report["safety"]["staged_secret_gate_passed"])
            self.assertEqual(report["safety"]["forbidden_staged_files"], [])
            self.assertEqual(report["deployment"]["app_release"], "releases/2026-11-23-v9")
            self.assertEqual(
                report["deployment"]["app_commit"],
                "1de9ee21255a560138b250fa0ec97aff81e444fc",
            )
            self.assertTrue(report["deployment"]["keep_songs"])

    def test_staged_credentials_or_private_work_fail_safety_gate_without_leaking_contents(self):
        preflight = load_preflight_module()
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._init_fake_repo(root)

            secret_dir = root / "guitarscribe/output/cloud-control"
            secret_dir.mkdir(parents=True)
            secret_file = secret_dir / "access.json"
            secret_file.write_text('{"password": "TOP_SECRET_VALUE_999"}', encoding="utf-8")
            ssh_file = secret_dir / "ssh"
            ssh_file.write_text("PRIVATE_KEY_MATERIAL_888", encoding="utf-8")

            subprocess.run(["git", "add", "-f", str(secret_file), str(ssh_file)], cwd=root, check=True)

            report = preflight.inspect_workspace(root)
            serialized = json.dumps(report)

            self.assertFalse(report["safety"]["staged_secret_gate_passed"])
            self.assertIn("guitarscribe/output/cloud-control/access.json", report["safety"]["forbidden_staged_files"])
            self.assertIn("guitarscribe/output/cloud-control/ssh", report["safety"]["forbidden_staged_files"])
            self.assertNotIn("TOP_SECRET_VALUE_999", serialized)
            self.assertNotIn("PRIVATE_KEY_MATERIAL_888", serialized)

    def test_sprint_backlog_presence_is_detected(self):
        preflight = load_preflight_module()
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._init_fake_repo(root)

            report_before = preflight.inspect_workspace(root)
            self.assertFalse(report_before["scrum"]["backlog_exists"])

            backlog = root / "guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md"
            backlog.parent.mkdir(parents=True)
            backlog.write_text("# Scrum Backlog\n", encoding="utf-8")

            report_after = preflight.inspect_workspace(root)
            self.assertTrue(report_after["scrum"]["backlog_exists"])
            self.assertEqual(
                report_after["scrum"]["backlog_path"],
                "guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md",
            )


if __name__ == "__main__":
    unittest.main()
