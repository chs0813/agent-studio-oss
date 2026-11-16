"""Original-format content import, real CLI/restart reads, source integrity and rollback."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / "resources/plugins/launch/agent-studio.easel/modules"
sys.path.insert(0, str(MODULES))


def snapshot(root):
    return {path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in root.rglob("*") if path.is_file()}


class MigrationSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="easel-migration-")
        self.root = Path(self.temp.name).resolve()
        self.workspace = self.root / "workspace"
        self.workspace.mkdir()
        self.source = self.root / "legacy"
        profile = self.source / "profiles" / "课程岗位"
        profile.mkdir(parents=True)
        (profile / "identity.md").write_bytes("# 中文账号\r\n每周二20:00，共4节，299元。\r\n".encode())
        (profile / "platforms.md").write_text("account-reference-old", encoding="utf-8")
        (profile / "memory.md").write_text("保留业务记忆", encoding="utf-8")
        templates = self.source / "templates"
        result = subprocess.run([sys.executable, "-B", "-S", str(MODULES / "vendor/templates.py"),
                                 "--root", str(templates), "save", "课程模板",
                                 "--text", "每周二20:00课程售价{{price}}元", "--description", "旧模板"],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        outputs = self.source / "outputs" / "课程"
        outputs.mkdir(parents=True)
        (outputs / "素材.txt").write_text("真实业务素材", encoding="utf-8")
        shutil.copyfile(outputs / "素材.txt", outputs / "相同内容.md")
        shutil.copyfile(PROJECT / "tests/fixtures/easel/image-input.png", outputs / "原图.png")
        (self.source / ".env").write_text("fixture-secret-never-imported", encoding="utf-8")
        (self.source / "outputs/_schedule.json").write_text('[]')
        publish = self.source / "outputs/_publish"
        publish.mkdir()
        (publish / "receipt.json").write_text('{"pending":true}')
        self.original = snapshot(self.source)

    def tearDown(self):
        self.assertEqual(snapshot(self.source), self.original, "Original data was changed")
        self.temp.cleanup()

    def call(self, request, code=0):
        result = subprocess.run([sys.executable, "-B", "-S", str(MODULES / "content_bridge.py"),
                                 "--workspace", str(self.workspace)], input=json.dumps(request),
                                text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, code, result.stderr)
        return json.loads(result.stdout)["value"] if code == 0 else result.stderr

    def plan(self, **extra):
        return self.call({"operation": "migrations.planSelected", "sourcePath": str(self.source), **extra})

    def apply(self, identifier):
        return self.call({"operation": "migrations.apply", "id": identifier})

    def test_legacy_last_replies_are_readable_snapshots_not_native_sessions(self):
        sessions = self.source / "outputs/_sessions"
        sessions.mkdir()
        replies = {}
        for status in ("done", "running"):
            name = f"web_{status}.json"
            payload = {"status": status, "text": "旧回复及素材 outputs/原片.mp4",
                       "at": "2026-10-05T08:00:00", "turn_id": f"original-{status}"}
            replies[name] = json.dumps(payload, ensure_ascii=False).encode()
            (sessions / name).write_bytes(replies[name])
        (sessions / "route.identity.json").write_text('{"agent_id":"old-persona"}')
        (sessions / "web_empty.json").write_text('{"status":"none","text":""}')
        (sessions / "web_invalid.json").write_text('not JSON')
        (sessions / "web_missing_time.json").write_text('{"status":"done","text":"reply"}')
        (sessions / "web_done.transport").write_text("acp")
        (sessions / "web_done.lock").write_text("lock")
        (sessions / ".hidden.json").write_bytes(replies["web_done.json"])
        jobs = sessions / "jobs"
        jobs.mkdir()
        (jobs / "original-done.jsonl").write_text('{"event":"token","text":"private"}\n')
        self.original = snapshot(self.source)
        plan = self.plan()
        rows = [item for item in plan["items"] if item["sourcePath"].startswith("outputs/_sessions/")]
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(item["category"] == "assets" for item in rows))
        self.assertTrue(all(item["name"].startswith("旧会话结果 · ") for item in rows))
        identifier = plan["entry"]["id"]
        self.apply(identifier)
        assets = self.call({"operation": "assets.list"})["items"]
        imported = [item for item in assets if item["name"].startswith("旧会话结果 · ")]
        self.assertEqual(len(imported), 2)
        for item in imported:
            self.assertEqual(item["kind"], "text")
            name = item["name"].removeprefix("旧会话结果 · ")
            self.assertEqual((self.workspace / item["path"]).read_bytes(), replies[name])
            self.assertEqual(self.call({"operation": "assets.readText", "id": item["id"]})["content"],
                             replies[name].decode())
        self.assertFalse((self.workspace / "outputs/_sessions").exists())
        repeated = self.plan()
        self.assertEqual(repeated["entry"]["id"], identifier)
        self.assertEqual(repeated["entry"]["state"], "applied")
        self.apply(identifier)
        self.assertEqual(self.call({"operation": "assets.list"})["items"], assets)
        self.call({"operation": "migrations.rollback", "id": identifier})
        self.assertEqual(self.call({"operation": "assets.list"})["items"], [])

    def test_import_reuse_real_owner_reads_and_full_rollback(self):
        plan = self.plan()
        identifier = plan["entry"]["id"]
        self.assertEqual(plan["entry"]["counts"], {"new": 5, "reuse": 0, "conflict": 0})
        # Same bytes under different names stay separate assets, each with its own source.
        self.assertTrue(all(item["sourcePaths"] for item in plan["items"]))
        self.assertEqual(self.apply(identifier)["entry"]["state"], "applied")
        before = snapshot(self.workspace)
        self.assertEqual(self.apply(identifier)["entry"]["state"], "applied")
        self.assertEqual(snapshot(self.workspace), before)
        self.assertEqual(self.plan()["entry"]["id"], identifier)
        self.call({"operation": "profiles.select", "name": "课程岗位"})
        self.assertIn("299元", self.call({"operation": "profiles.context"})["content"])
        self.assertIn("account-reference-old", self.call({"operation": "profiles.context"})["content"])
        template = self.call({"operation": "templates.get", "name": "课程模板"})
        self.assertIn("{{price}}", template["content"])
        original_index = json.loads((self.source / "templates/INDEX.json").read_text())
        self.assertEqual(template["entry"], original_index["templates"][0])
        assets = self.call({"operation": "assets.list"})["items"]
        self.assertEqual(len(assets), 3)
        text = next(item for item in assets if item["kind"] == "text")
        self.assertIn("真实业务素材", self.call({"operation": "assets.readText", "id": text["id"]})["content"])
        self.assertEqual((self.workspace / '.easel-studio/profiles/课程岗位/identity.md').read_bytes(),
                         (self.source / 'profiles/课程岗位/identity.md').read_bytes())
        self.assertFalse(any(b"fixture-secret-never-imported" in path.read_bytes() for path in self.workspace.rglob("*") if path.is_file()))
        self.assertFalse((self.workspace / "outputs/_schedule.json").exists())
        self.assertEqual(self.call({"operation": "migrations.rollback", "id": identifier})["entry"]["state"], "rolled_back")
        self.assertEqual(self.call({"operation": "profiles.list"})["items"], [])
        self.assertEqual(self.call({"operation": "templates.list"})["items"], [])
        self.assertEqual(self.call({"operation": "assets.list"})["items"], [])
        self.assertEqual(self.call({"operation": "profiles.list"})["selected"], None)
        self.assertEqual(self.call({"operation": "migrations.rollback", "id": identifier})["entry"]["state"], "rolled_back")
        fresh = self.plan()["entry"]["id"]
        self.assertNotEqual(fresh, identifier)
        self.apply(fresh)
        self.call({"operation": "migrations.rollback", "id": identifier})
        self.assertEqual(self.call({"operation": "profiles.list"})["total"], 1)

    def test_conflicts_and_stale_preview_do_not_overwrite(self):
        self.call({"operation": "profiles.create", "name": "课程岗位"})
        plan = self.plan()
        self.assertEqual(plan["entry"]["counts"]["conflict"], 1)
        self.call({"operation": "migrations.apply", "id": plan["entry"]["id"]}, code=2)
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 0)
        self.call({"operation": "profiles.delete", "name": "课程岗位"})
        # A fresh preview can resolve a removed conflict; stale previews remain refused.
        self.call({"operation": "migrations.apply", "id": plan["entry"]["id"]}, code=2)
        self.assertEqual(self.plan()["entry"]["counts"]["conflict"], 0)
        self.apply(plan["entry"]["id"])

    def test_later_edits_block_all_rollback_mutations(self):
        identifier = self.plan()["entry"]["id"]
        self.apply(identifier)
        self.call({"operation": "profiles.writeFile", "name": "课程岗位", "filename": "memory.md", "content": "后续修改"})
        before = snapshot(self.workspace)
        self.assertIn("later changes", self.call({"operation": "migrations.rollback", "id": identifier}, code=2))
        self.assertEqual(snapshot(self.workspace), before)
        used = self.call({"operation": "templates.use", "name": "课程模板", "values": {"price": "299"}})
        self.assertIn("299", used["content"])

    def test_existing_identical_data_survives_rollback(self):
        self.call({"operation": "assets.importSelected", "paths": [str(self.source / "outputs/课程/原图.png")]})
        identifier = self.plan()["entry"]["id"]
        self.apply(identifier)
        self.call({"operation": "migrations.rollback", "id": identifier})
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 1)

    def test_source_change_after_preview_and_native_grant_boundary(self):
        self.assertIn("not granted", self.call({"operation": "migrations.planSelected", "sourcePath": str(self.source), "allowedSourceRoots": []}, code=2))
        plan = self.plan(allowedSourceRoots=[str(self.source)])
        self.assertIn("not granted", self.call({"operation": "migrations.apply", "id": plan["entry"]["id"], "allowedSourceRoots": []}, code=2))
        path = self.source / "profiles/课程岗位/memory.md"
        original = path.read_bytes()
        path.write_text("changed", encoding="utf-8")
        self.assertIn("Source changed", self.call({"operation": "migrations.apply", "id": plan["entry"]["id"]}, code=2))
        path.write_bytes(original)
        self.assertEqual(self.call({"operation": "profiles.list"})["items"], [])

    def test_interrupted_apply_reconciles_intent_and_resumes_on_a_new_process(self):
        identifier = self.plan()["entry"]["id"]
        script = (f"import sys,os,json\nfrom pathlib import Path\nsys.path.insert(0,{str(MODULES)!r})\n"
                  "from content_bridge import execute\nimport content_migration_writes\n"
                  "original=content_migration_writes.write_item\n"
                  "def interrupted(paths,source,item):\n original(paths,source,item)\n os._exit(75)\n"
                  "content_migration_writes.write_item=interrupted\n"
                  f"execute(Path({str(self.workspace)!r}),{{'operation':'migrations.apply','id':{identifier!r}}})\n")
        exited = subprocess.run([sys.executable, "-B", "-S", "-c", script], capture_output=True, timeout=15)
        self.assertEqual(exited.returncode, 75, exited.stderr)
        self.assertEqual(self.call({"operation": "migrations.get", "id": identifier})["entry"]["state"], "applying")
        self.assertEqual(self.apply(identifier)["entry"]["state"], "applied")
        self.assertEqual(self.call({"operation": "profiles.list"})["total"], 1)

    def test_forged_receipt_cannot_delete_another_workspace_file(self):
        identifier = self.plan()["entry"]["id"]
        self.apply(identifier)
        unrelated = self.workspace / "keep.txt"
        unrelated.write_text("Keep user changes")
        receipt = self.workspace / ".easel-studio/migrations" / f"{identifier}.json"
        data = json.loads(receipt.read_text())
        item = next(item for item in data["items"] if item["category"] == "assets")
        item["targetPath"] = "keep.txt"
        receipt.write_text(json.dumps(data))
        self.call({"operation": "migrations.rollback", "id": identifier}, code=2)
        self.assertEqual(unrelated.read_text(), "Keep user changes")

    def test_legacy_reply_exception_does_not_grant_other_session_state(self):
        identifier = self.plan()["entry"]["id"]
        receipt = self.workspace / ".easel-studio/migrations" / f"{identifier}.json"
        original_plan = json.loads(receipt.read_text())
        for relative in ("_sessions/route.identity.json", "_sessions/route.IDENTITY.JSON", "_sessions/.hidden.json",
                         "_sessions/jobs/reply.json", "_sessions/nested/reply.json", "_login/cookie.json"):
            with self.subTest(relative=relative):
                source = self.source / "outputs" / relative
                source.parent.mkdir(parents=True, exist_ok=True)
                source.write_text('{"status":"done","text":"state","at":"original"}')
                self.original = snapshot(self.source)
                data = json.loads(json.dumps(original_plan))
                item = next(item for item in data["items"] if item["category"] == "assets")
                sha = hashlib.sha256(source.read_bytes()).hexdigest()
                item.update(assetId=sha[:32], targetPath=f"outputs/_inbox/studio-assets/{sha[:32]}.json")
                item["files"] = [{"path": f"outputs/{relative}", "sha256": sha}]
                receipt.write_text(json.dumps(data))
                self.assertIn("outside original business outputs", self.call(
                    {"operation": "migrations.apply", "id": identifier}, code=2))
                self.assertEqual(self.call({"operation": "assets.list"})["items"], [])

    def test_source_symlinks_are_rejected(self):
        file = self.source / "profiles/课程岗位/linked.md"
        file.symlink_to(self.source / ".env")
        self.original = snapshot(self.source)
        self.assertIn("symlink", self.call({"operation": "migrations.planSelected", "sourcePath": str(self.source)}, code=2))

    def test_original_template_index_change_after_preview_is_refused(self):
        identifier = self.plan()["entry"]["id"]
        index = self.source / "templates/INDEX.json"
        original = index.read_bytes()
        data = json.loads(original)
        data["templates"][0]["usage_count"] += 1
        index.write_text(json.dumps(data))
        try:
            self.assertIn("Source changed", self.call({"operation": "migrations.apply", "id": identifier}, code=2))
            self.assertEqual(self.call({"operation": "profiles.list"})["total"], 0)
        finally:
            index.write_bytes(original)

    def test_another_import_reference_prevents_shared_data_deletion(self):
        identifier = self.plan()["entry"]["id"]
        self.apply(identifier)
        other = self.root / "other-source"
        shutil.copytree(self.source, other)
        second = self.call({"operation": "migrations.planSelected", "sourcePath": str(other)})
        self.assertEqual(second["entry"]["counts"]["reuse"], 5)
        self.apply(second["entry"]["id"])
        self.assertIn("Another active import", self.call({"operation": "migrations.rollback", "id": identifier}, code=2))
        self.call({"operation": "migrations.rollback", "id": second["entry"]["id"]})
        self.call({"operation": "migrations.rollback", "id": identifier})
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 0)


if __name__ == "__main__":
    unittest.main()
