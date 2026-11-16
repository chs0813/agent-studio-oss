"""Planning skills use pristine references and the existing calendar/profile owners."""
import importlib.util
import json
import sys
import unittest
from datetime import date
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    "skill_task_smoke", Path(__file__).with_name("easel-skill-task-smoke.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

SKILLS = (
    "skill-account-diagnosis", "skill-audience-profiler", "skill-campaign-planner",
    "skill-carousel-planner", "skill-collab-proposal", "skill-community-ops",
    "skill-competitor-analysis", "skill-content-calendar", "skill-content-gap-analysis",
    "skill-content-matrix", "skill-content-repurposing", "skill-content-strategy",
    "skill-cross-platform-diff", "skill-hook-generator", "skill-positioning-analysis",
    "skill-seo-quality", "skill-strategy-advisor", "skill-topic-evaluator",
    "skill-persona-check", "skill-article-outline")


class PlanningTaskSmoke(base.SkillTaskSmoke):
    def test_planning_skills_share_the_existing_preparation_entry(self):
        for name in SKILLS:
            with self.subTest(name=name):
                task = self.call({"operation": "skills.prepare", "name": name,
                                  "input": "仅使用提供的数据，规划小红书内容；不发布。"})
                self.assertEqual(task["kind"], "skill_task")
                self.assertIn("当前 Studio 运营规划接线", task["prompt"])
                self.assertIn("不对外发布", task["prompt"])
                self.assertTrue(self.call({"operation": "skills.get", "name": name})["entry"]["taskReady"])

    def test_calendar_and_shared_rules_are_included_without_a_second_writer(self):
        self.call({"operation": "schedule.create", "title": "已有排期，不能重复",
                   "date": date.today().isoformat(), "platform": "小红书"})
        calendar = self.workspace / "outputs/_schedule.json"
        before = calendar.read_bytes()
        task = self.call({"operation": "skills.prepare", "name": "skill-content-calendar",
                          "input": "根据现有排期规划两周选题"})
        self.assertIn("已有排期，不能重复", task["prompt"])
        self.assertIn("schedule.context", task["prompt"])
        self.assertIn("skills/shared/pillar-and-cadence.md", [r["filename"] for r in task["references"]])
        self.assertEqual(before, calendar.read_bytes())
        for ref in task["references"]:
            filename = ref["filename"]
            root = base.MODULES / "vendor/skills/skill-content-calendar"
            if filename.startswith("skills/shared/"):
                root = base.MODULES / "vendor/shared"
                filename = filename.removeprefix("skills/shared/")
            self.assertIn((root / filename).read_text(), task["prompt"])

    def test_corrupt_calendar_is_reported_without_replacing_user_data(self):
        calendar = self.workspace / "outputs/_schedule.json"
        calendar.parent.mkdir(exist_ok=True)
        calendar.write_text(json.dumps({"unexpected": "data"}))
        before = calendar.read_bytes()
        error = self.call({"operation": "skills.prepare", "name": "skill-content-calendar",
                           "input": "排期"}, code=2)
        self.assertIn("Planning data must be an array", error)
        self.assertEqual(before, calendar.read_bytes())


if __name__ == "__main__":
    unittest.main()
