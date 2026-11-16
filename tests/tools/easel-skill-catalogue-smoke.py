"""Real CLI acceptance of catalogue paging, original document identity, and lookup boundaries."""
import hashlib
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / "resources/plugins/launch/agent-studio.easel/modules"


class SkillCatalogueSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="agent-studio-easel-skills-")
        self.root = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request, code=0):
        result = subprocess.run(
            [sys.executable, "-S", str(MODULES / "content_bridge.py"), "--workspace", str(self.root)],
            input=json.dumps(request), text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, code, result.stderr)
        return json.loads(result.stdout)["value"] if not code else result.stderr

    def test_all_original_documents_survive_paging_and_reading_without_site_packages(self):
        manifest = json.loads((MODULES / "vendor/skills/catalogue.json").read_text())
        self.assertEqual(len(manifest), 115)
        self.assertIn('skill-record-card', [item['name'] for item in manifest])
        found = []
        offset = 0
        while offset is not None:
            result = self.call({"operation": "skills.list", "offset": offset})
            self.assertEqual(result["total"], len(manifest))
            found.extend(result["items"])
            offset = result["nextOffset"]
        self.assertEqual([item["name"] for item in found], [item["name"] for item in manifest])
        for item in manifest:
            result = self.call({"operation": "skills.get", "name": item["name"]})
            data = (MODULES / "vendor/skills" / item["name"] / "SKILL.md").read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), item["sha256"])
            self.assertEqual(result["markdown"], data.decode("utf-8"))
            self.assertEqual(result["entry"]["sha256"], "sha256:" + item["sha256"])
        self.assertFalse((self.root / ".easel-studio/selection.json").exists())

    def test_search_layer_filter_and_original_multiline_description(self):
        result = self.call({"operation": "skills.list", "query": "TEXT-POLISHER"})
        self.assertIn("text-polisher", [item["name"] for item in result["items"]])
        self.assertGreater(result["total"], 1)  # Related descriptions also reference this skill.
        skill = self.call({"operation": "skills.get", "name": "text-polisher"})
        self.assertIn("七轮", skill["entry"]["description"])
        self.assertFalse(skill["content"].startswith("---"))
        layer = skill["entry"]["layer"]
        filtered = self.call({"operation": "skills.list", "query": "text-polisher", "layer": layer})
        self.assertIn("text-polisher", [item["name"] for item in filtered["items"]])
        self.assertTrue(all(item["layer"] == layer for item in filtered["items"]))
        self.assertEqual(self.call({"operation": "skills.list", "query": "missing-skill-999"})["total"], 0)

    def test_invalid_names_and_layers_do_not_read_outside_the_catalogue(self):
        for name in ("../persona.py", "missing-skill-999", "text-polisher/../../catalogue.json"):
            self.call({"operation": "skills.get", "name": name}, code=2)
        self.call({"operation": "skills.list", "layer": "unknown"}, code=2)
        self.call({"operation": "skills.list", "offset": -1}, code=2)

    def test_original_chinese_display_name_is_shared_by_search_and_detail(self):
        result = self.call({"operation": "skills.list", "query": "文稿转 PDF / 长图"})
        self.assertEqual([item["name"] for item in result["items"]], ["doc-convert"])
        detail = self.call({"operation": "skills.get", "name": "doc-convert"})
        self.assertEqual(detail["entry"]["displayName"], "文稿转 PDF / 长图")
        self.assertEqual(result["items"][0], detail["entry"])
        fallback = self.call({"operation": "skills.get", "name": "video-production"})
        self.assertEqual(fallback["entry"]["displayName"], "video-production")

    def test_source_display_name_snapshot_rejects_executable_or_nonstring_values(self):
        parse = runpy.run_path(str(PROJECT / "config/scripts/factory-sync-upstream.py"))["parse_display_names"]
        prefix = "export const SKILL_DISPLAY_NAMES: Record<string, string> = "
        self.assertEqual(parse(prefix + "{\n  'doc-convert': '文稿转 PDF / 长图',\n};\n"),
                         {"doc-convert": "文稿转 PDF / 长图"})
        for value in ("{\n 'doc-convert': 3,\n}", "{\n 'doc-convert': run(),\n}"):
            with self.assertRaises(ValueError):
                parse(prefix + value + ";\n")

if __name__ == "__main__":
    unittest.main()
