"""Original planning CRUD, calendar calculation and migration through real CLI processes."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / "resources/plugins/launch/agent-studio.easel/modules"
sys.path.insert(0, str(MODULES))
from content_planning import calendar_call
from vendor import calendar_ops


class PlanningSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="easel-planning-")
        self.root = Path(self.temporary.name).resolve()
        self.workspace = self.root / "workspace"
        self.workspace.mkdir()
        self.source = self.root / "legacy"
        self.source.mkdir()
        self.today = datetime.now(timezone(timedelta(hours=8))).date()

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, operation, fails=False, **params):
        result = subprocess.run([sys.executable, "-X", "utf8", "-S", str(MODULES / "content_bridge.py"),
                                 "--workspace", str(self.workspace)],
                                input=json.dumps({"operation": operation, **params}), text=True,
                                capture_output=True, timeout=15,
                                env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
        if fails:
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            return result.stderr
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["value"]

    def test_breakdown_cli_rejects_invalid_input_without_creating_ideas(self):
        for value in ("", "   ", 3, "a" * (1024 * 1024 + 1)):
            with self.subTest(input_type=type(value).__name__):
                self.assertIn("Provide breakdown content", self.call(
                    "breakdown.prepare", fails=True, input=value))
        self.assertEqual(self.call("ideas.list")["total"], 0)

    def test_breakdown_creator_profile_cannot_escape_its_existing_owner(self):
        self.call("breakdown.prepare", fails=True, input="原内容", profile="../../outside")
        self.assertEqual(self.call("ideas.list")["total"], 0)

    def legacy(self, category, entries):
        outputs = self.source / "outputs"
        outputs.mkdir(exist_ok=True)
        target = outputs / f"_{category}.json"
        target.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
        return target

    def plan(self):
        return self.call("migrations.planSelected", sourcePath=str(self.source), allowedSourceRoots=[str(self.source)])["entry"]["id"]

    def test_original_crud_and_normalization_persist_across_processes(self):
        idea = self.call("ideas.create", title="  课程研究  ", note="原备注", source="https://example.com/report", status="invalid")["entry"]
        self.assertEqual(idea["title"], "课程研究")
        self.assertEqual(idea["status"], "pending")
        self.assertIsInstance(idea["created"], int)
        self.assertEqual(len(idea["id"]), 12)
        changed = self.call("ideas.update", id=idea["id"], title="", note="继续", source=idea["source"], status="doing")["entry"]
        self.assertEqual(changed["created"], idea["created"])
        self.assertEqual(changed["title"], idea["title"])
        entry = self.call("schedule.create", title="", date=self.today.isoformat(), kind="event", status="bad", source="bad", event_type="节日", end_date=(self.today + timedelta(days=2)).isoformat())["entry"]
        self.assertEqual((entry["title"], entry["kind"], entry["source"], entry["status"]), ("未命名活动", "event", "manual", "idea"))
        read = self.call("schedule.get", id=entry["id"])["entry"]
        self.assertEqual(entry, read)
        self.call("schedule.delete", id=entry["id"])
        self.call("ideas.delete", id=idea["id"])
        self.assertEqual(self.call("schedule.list")["total"], 0)
        self.assertEqual(self.call("ideas.list")["total"], 0)
        self.call("ideas.delete", fails=True, id=idea["id"])

    def test_summary_matches_original_script_and_filters_old_kind(self):
        published = self.call("schedule.create", title="已发布", date=(self.today-timedelta(days=10)).isoformat(), platform="小红书", status="published", source="publish-page", url="https://example.com/post")["entry"]
        self.call("schedule.create", title="临近活动", date=(self.today+timedelta(days=3)).isoformat(), kind="event", event_type="平台活动")
        self.call("schedule.create", title="待发", date=(self.today+timedelta(days=1)).isoformat(), status="scheduled")
        data = self.workspace / "outputs/_schedule.json"
        raw = json.loads(data.read_text()); raw[0].pop("kind"); data.write_text(json.dumps(raw, ensure_ascii=False))
        expected = calendar_call(calendar_ops.cmd_context, data=str(data), days=14, gap=7)
        result = self.call("schedule.context")["summary"]
        self.assertEqual(result, expected)
        self.assertEqual(self.call("schedule.context", days=999)["summary"]["window_days"], 90)
        self.assertEqual(self.call("schedule.context", days=0)["summary"]["window_days"], 1)
        self.assertEqual(result["per_platform"][0]["days_since_last"], 10)
        self.assertEqual(len(result["suggestions"]), 2)
        self.assertEqual(self.call("schedule.list", itemKind="content", platform="xiaohongshu")["items"][0]["id"], published["id"])
        self.assertEqual(self.call("schedule.list", since=self.today.isoformat(), until=(self.today+timedelta(days=1)).isoformat())["total"], 1)

    def test_import_preserves_ids_fields_links_and_rollback_preserves_new_rows(self):
        rows = [{"id": "original-calendar", "title": "原排期", "date": self.today.isoformat(), "status": "published", "source": "publish-page", "url": "https://example.com/published", "platform": "B站", "legacy_extra": {"result": "original-ref"}}]
        ideas = [{"id": "original-idea", "title": "原选题", "note": "原备注", "source": "来源引用", "status": "pending", "created": 1700000000, "legacy_extra": "kept"}]
        files = [self.legacy("schedule", rows), self.legacy("ideas", ideas)]
        before = [p.read_bytes() for p in files]
        identifier = self.plan()
        self.assertEqual(self.call("migrations.apply", id=identifier)["entry"]["counts"]["new"], 2)
        self.assertEqual(self.call("schedule.get", id=rows[0]["id"])["entry"], rows[0])
        self.assertEqual(self.call("ideas.get", id=ideas[0]["id"])["entry"], ideas[0])
        self.assertEqual(self.plan(), identifier)
        added = self.call("schedule.create", title="导入后新增", date=self.today.isoformat())["entry"]
        self.call("migrations.rollback", id=identifier)
        self.assertEqual(self.call("schedule.list")["items"], [added])
        self.assertEqual(self.call("ideas.list")["total"], 0)
        self.assertEqual(before, [p.read_bytes() for p in files])

    def test_existing_reuse_conflicts_and_later_edits(self):
        original = self.call("ideas.create", title="已有选题")["entry"]
        self.legacy("ideas", [original])
        reused = self.plan(); self.call("migrations.apply", id=reused); self.call("migrations.rollback", id=reused)
        self.assertEqual(self.call("ideas.get", id=original["id"])["entry"], original)
        self.legacy("ideas", [{**original, "title": "冲突"}])
        conflict = self.plan()
        self.call("migrations.apply", fails=True, id=conflict)
        self.call("ideas.delete", id=original["id"])
        fresh = self.plan(); self.call("migrations.apply", id=fresh)
        self.call("ideas.update", id=original["id"], title="用户修改", note="保留", status="done")
        self.call("migrations.rollback", fails=True, id=fresh)
        self.assertEqual(self.call("ideas.get", id=original["id"])["entry"]["title"], "用户修改")

    def test_corrupt_json_duplicate_ids_and_source_drift_are_preserved(self):
        self.legacy("ideas", [{"id": "same", "title": "a"}, {"id": "same", "title": "b"}])
        self.call("migrations.planSelected", fails=True, sourcePath=str(self.source), allowedSourceRoots=[str(self.source)])
        source = self.legacy("ideas", [{"id": "one", "title": "原始"}]); identifier = self.plan()
        source.write_text('[]')
        self.call("migrations.apply", fails=True, id=identifier)
        target = self.workspace / "outputs/_ideas.json"; target.parent.mkdir(exist_ok=True); target.write_text('{broken')
        self.call("ideas.create", fails=True, title="不能覆盖")
        self.assertEqual(target.read_text(), '{broken')

    def test_prepared_task_uses_same_idea_profile_and_calendar(self):
        self.call("profiles.create", name="测试画像")
        self.call("profiles.writeFile", name="测试画像", filename="identity.md", content="共4节，299元。")
        self.call("profiles.select", name="测试画像")
        idea = self.call("ideas.create", title="课程介绍", source="原来源")["entry"]
        self.call("schedule.create", title="周二课程", date=self.today.isoformat())
        task = self.call("ideas.prepare", id=idea["id"])
        self.assertEqual(task["kind"], "planning_task")
        for value in ['原来源', '课程介绍', '周二课程', '299元']:
            self.assertIn(value, task["prompt"])
        self.assertEqual(task["profile"], "测试画像")
        self.assertEqual(self.call("ideas.get", id=idea["id"])["entry"]["status"], "pending")

    def test_publish_check_rejects_nonexistent_calendar_dates(self):
        for value in ("2026-02-30", "2026-13-01", "2026-04-31"):
            entry = self.call("schedule.create", title="Calendar check", date=value,
                              platform="test", note="Ready draft")["entry"]
            result = self.call("schedule.check", id=entry["id"])
            self.assertEqual(result["verdict"], "attention")
            self.assertFalse(next(rule for rule in result["items"] if rule["key"] == "date")["ok"])
        valid = self.call("schedule.create", title="Leap day", date="2028-02-29",
                          platform="test", note="Ready draft")["entry"]
        self.assertEqual(self.call("schedule.check", id=valid["id"])["verdict"], "ok")

    def test_publish_check_records_persist_and_validate(self):
        schedule = self.call("schedule.create", title="发布前验收", date=self.today.isoformat(), kind="content")["entry"]
        idea = self.call("ideas.create", title="检查选题")["entry"]
        first = self.call("schedule.check", id=schedule["id"])
        self.assertEqual(first["kind"], "publish_check")
        self.assertEqual(first["verdict"], "attention")
        self.assertTrue(any(rule["key"] == "platform" and not rule["ok"] for rule in first["items"]))
        checked = self.call("schedule.update", id=schedule["id"], title="发布前验收", date=schedule["date"], platform="小红书", note="复查", status="draft", source="manual", kind="content")["entry"]
        second = self.call("schedule.check", id=schedule["id"])
        self.assertEqual(second["verdict"], "ok")
        idea_result = self.call("ideas.check", id=idea["id"])
        self.assertEqual(idea_result["verdict"], "attention")
        self.assertTrue(any(rule["key"] == "source" and not rule["ok"] for rule in idea_result["items"]))
        listing = self.call("schedule.checks")
        self.assertEqual(listing["kind"], "publish_checks")
        self.assertEqual(listing["total"], 3)
        filtered = self.call("ideas.checks", filterCategory="ideas")
        self.assertEqual(filtered["total"], 1)
        data = self.workspace / "outputs" / "_publish_checks.json"
        self.assertTrue(data.exists())
        self.assertEqual(len(json.loads(data.read_text())), 3)
        self.call("schedule.check", fails=True, id="missing")
        self.call("schedule.checks", fails=True, offset="x")
        data.write_text('{broken')
        self.call("schedule.checks", fails=True)
        self.assertEqual(data.read_text(), '{broken')

    def test_distinct_imports_in_same_calendar_do_not_block_each_other(self):
        self.legacy("schedule", [{"id": "a", "title": "第一项", "date": self.today.isoformat()}]); first = self.plan(); self.call("migrations.apply", id=first)
        self.legacy("schedule", [{"id": "b", "title": "第二项", "date": self.today.isoformat()}]); second = self.plan(); self.call("migrations.apply", id=second)
        self.call("migrations.rollback", id=first)
        self.assertEqual(self.call("schedule.list")["items"][0]["id"], "b")
        self.call("migrations.rollback", id=second)
        self.assertEqual(self.call("schedule.list")["total"], 0)

    def test_abrupt_exit_after_planning_owner_commit_recovers_without_duplicate_ids(self):
        self.legacy("ideas", [{"id": "interrupted-idea", "title": "中断选题", "status": "pending", "created": 1700000000}])
        identifier = self.plan()
        script = (f"import os,sys\nfrom pathlib import Path\nsys.dont_write_bytecode=True\nsys.path.insert(0,{str(MODULES)!r})\n"
                  "import content_bridge,content_migration_writes\noriginal=content_migration_writes.write_item\n"
                  "def interrupted(paths,source,item):\n original(paths,source,item)\n os._exit(75)\n"
                  "content_migration_writes.write_item=interrupted\n"
                  f"content_bridge.execute(Path({str(self.workspace)!r}),{{'operation':'migrations.apply','id':{identifier!r}}})\n")
        exited = subprocess.run([sys.executable, "-X", "utf8", "-S", "-c", script], capture_output=True, timeout=15)
        self.assertEqual(exited.returncode, 75, exited.stderr)
        self.assertEqual(self.call("migrations.apply", id=identifier)["entry"]["state"], "applied")
        self.assertEqual(self.call("ideas.list")["total"], 1)
        self.call("migrations.rollback", id=identifier)
        self.assertEqual(self.call("ideas.list")["total"], 0)


if __name__ == "__main__":
    unittest.main()
