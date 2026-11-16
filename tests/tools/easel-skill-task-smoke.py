"""Actual shared CLI preparation with original resources, profile context and input boundaries."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / "resources/plugins/launch/agent-studio.easel/modules"


class SkillTaskSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="easel-skill-task-")
        self.workspace = Path(self.temporary.name)
        self.bridge = MODULES / "content_bridge.py"

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request, code=0, timeout=15):
        result = subprocess.run([sys.executable, "-S", str(self.bridge),
                                 "--workspace", str(self.workspace)], input=json.dumps(request),
                                text=True, capture_output=True, timeout=timeout)
        self.assertEqual(result.returncode, code, result.stderr)
        return json.loads(result.stdout)["value"] if not code else result.stderr

    def test_original_references_and_input_are_in_the_task(self):
        result = self.call({"operation": "skills.prepare", "name": "text-polisher",
                            "input": "原文：课程每次90分钟，售价299元。"})
        self.assertEqual(result["kind"], "skill_task")
        self.assertIsNone(result["profile"])
        self.assertIn(result["input"], result["prompt"])
        self.assertEqual(len(result["references"]), 6)
        for ref in result["references"]:
            path = MODULES / "vendor/skills/text-polisher" / ref["filename"]
            self.assertIn(path.read_text(), result["prompt"])
            self.assertEqual(ref["sha256"], "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertTrue(self.call({"operation": "skills.get", "name": "text-polisher"})["entry"]["taskReady"])

    def test_selected_profile_style_is_preserved(self):
        self.call({"operation": "profiles.create", "name": "copywriter"})
        self.call({"operation": "profiles.writeFile", "name": "copywriter", "filename": "style.md",
                   "content": "语气平实，面向第一次上课的学生，不制造焦虑。"})
        self.call({"operation": "profiles.select", "name": "copywriter"})
        result = self.call({"operation": "skills.prepare", "name": "text-polisher", "input": "课程介绍"})
        self.assertEqual(result["profile"], "copywriter")
        self.assertIn("不制造焦虑", result["prompt"])

    def test_ecommerce_preserves_templates_without_loading_all_of_them(self):
        result = self.call({"operation": "skills.prepare", "name": "ecom-details-image",
                            "input": "仅策划：童装棉质T恤，商品主图与详情页，无销量或认证证据。"})
        self.assertTrue(self.call({"operation": "skills.get", "name": "ecom-details-image"})["entry"]["taskReady"])
        templates = [ref for ref in result["references"]
                     if ref["filename"].startswith("references/templates/")]
        self.assertEqual(len(templates), 25)
        for ref in templates:
            path = MODULES / "vendor/skills/ecom-details-image" / ref["filename"]
            self.assertEqual(ref["sha256"], "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertIn(str(path), result["prompt"])
            self.assertNotIn(path.read_text(), result["prompt"])
        self.assertIn("E-commerce infographic", result["prompt"])
        self.assertIn('"operation":"image.generate"', result["prompt"])
        self.assertIn("禁止运行原generate_image.py", result["prompt"])
        self.assertIn("真实生图未完成", result["prompt"])

    def test_clipify_original_binary_and_scripts_are_frozen_and_task_ready(self):
        result = self.call({'operation': 'skills.prepare', 'name': 'clipify',
                            'input': '仅准备：确认后制作竖版片段；不要执行或发布。'})
        self.assertTrue(self.call({'operation': 'skills.get', 'name': 'clipify'})['entry']['taskReady'])
        self.assertEqual(len(result['references']), 6)
        self.assertIn('wordTimestamps=true', result['prompt'])
        self.assertIn('30fps', result['prompt'])
        for reference in result['references']:
            path = MODULES / 'vendor/skills/clipify' / reference['filename']
            self.assertEqual(reference['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
            if path.suffix == '.png':
                self.assertIn(str(path), result['prompt'])
            else:
                self.assertIn(path.read_text(), result['prompt'])

    def test_empty_and_oversized_input_are_rejected(self):
        for request in [
                {"name": "text-polisher", "input": " "},
                {"name": "text-polisher", "input": "x" * 16001},
                {"name": "../text-polisher", "input": "text"},
                {"name": "text-polisher", "input": "text", "profile": "missing"}]:
            self.call({"operation": "skills.prepare", **request}, code=2)
        page = self.call({"operation": "skills.list"})
        self.assertEqual(page['total'], 114)
        entries = page['items']
        for offset in range(50, page['total'], 50):
            entries.extend(self.call({'operation': 'skills.list', 'offset': offset})['items'])
        self.assertEqual(len(entries), 114)
        self.assertTrue(all(item["taskReady"] for item in entries))

    def test_missing_resource_registration_still_rejects_preparation(self):
        sys.dont_write_bytecode = True
        sys.path.insert(0, str(MODULES))
        from content_skill_tasks import prepare
        with self.assertRaisesRegex(ValueError, 'dependencies have not been migrated'):
            prepare(None, {}, {}, None)

    def test_a_changed_original_reference_is_rejected_before_a_task_is_prepared(self):
        private_modules = self.workspace / "private-modules"
        shutil.copytree(MODULES, private_modules, ignore=shutil.ignore_patterns("__pycache__"))
        self.bridge = private_modules / "content_bridge.py"
        reference = private_modules / "vendor/skills/text-polisher/references/zh-ai-markers.md"
        reference.write_text("changed reference", encoding="utf-8")
        error = self.call({"operation": "skills.prepare", "name": "text-polisher", "input": "课程介绍"}, code=2)
        self.assertIn("resource hash mismatch", error)

    def test_changed_ecommerce_template_cannot_hide_behind_lazy_loading(self):
        private_modules = self.workspace / "private-modules"
        shutil.copytree(MODULES, private_modules, ignore=shutil.ignore_patterns("__pycache__"))
        self.bridge = private_modules / "content_bridge.py"
        template = private_modules / "vendor/skills/ecom-details-image/references/templates/11-infographic.json"
        template.write_text('{"prompt_template":"changed"}', encoding="utf-8")
        error = self.call({"operation": "skills.prepare", "name": "ecom-details-image",
                           "input": "商品详情页"}, code=2)
        self.assertIn("resource hash mismatch", error)


if __name__ == "__main__":
    unittest.main()
