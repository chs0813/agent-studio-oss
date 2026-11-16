"""Real-process acceptance of the shared content data owner; no provider requests."""
import concurrent.futures
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
BRIDGE = PROJECT / "resources/plugins/launch/agent-studio.easel/modules/content_bridge.py"


class ContentModuleSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="agent-studio-easel-content-")
        self.root = Path(self.temporary.name).resolve()

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request, *, code=0, no_site=False):
        args = [sys.executable, *(["-S"] if no_site else []), str(BRIDGE), "--workspace", str(self.root)]
        result = subprocess.run(args, input=json.dumps(request), text=True, capture_output=True,
                                timeout=15, cwd=self.root)
        self.assertEqual(result.returncode, code, result.stderr)
        return json.loads(result.stdout)["value"] if code == 0 else result.stderr

    def test_profile_dimensions_selection_and_context_survive_process_restart(self):
        created = self.call({"operation": "profiles.create", "name": "Studio 示例"}, no_site=True)
        self.assertEqual(len(created["files"]), 6)
        for filename in ["audience.md", "platforms.md", "preferences.md", "memory.md"]:
            self.call({"operation": "profiles.writeFile", "name": "Studio 示例",
                       "filename": filename, "content": ""})
        for filename, content in [("style.md", "Concise style"), ("identity.md", "Example identity")]:
            self.call({"operation": "profiles.writeFile", "name": "Studio 示例",
                       "filename": filename, "content": content})
        self.call({"operation": "profiles.select", "name": "Studio 示例"})
        self.assertEqual(self.call({"operation": "profiles.list"})["selected"], "Studio 示例")
        self.assertEqual(self.call({"operation": "profiles.context"})["content"],
                         "Example identity\n\n---\n\nConcise style")
        error = self.call({"operation": "profiles.create", "name": "Studio 示例"}, code=2)
        self.assertIn("already exists", error)
        self.call({"operation": "profiles.delete", "name": "Studio 示例"})
        self.assertIsNone(self.call({"operation": "profiles.list"})["selected"])

    def test_template_source_reuse_variable_filling_and_real_output(self):
        self.call({"operation": "templates.save", "name": "Launch", "category": "general",
                   "content": "# {{title}}\nAudience: {{audience}}", "profile": "shared"})
        self.call({"operation": "templates.edit", "name": "Launch", "category": "wechat",
                   "content": "# {{title}}\nHello {{audience}}"})
        used = self.call({"operation": "templates.use", "name": "Launch",
                          "values": {"title": "Shared module", "audience": "reader"},
                          "outputPath": "outputs/drafts/launch.md"})
        self.assertEqual(used["entry"]["usage_count"], 1)
        self.assertEqual(used["entry"]["category"], "wechat")
        output = self.root / used["output"]["path"]
        self.assertEqual(output.read_text(), "# Shared module\nHello reader\n")
        self.assertEqual(used["output"]["sha256"], "sha256:" + hashlib.sha256(output.read_bytes()).hexdigest())
        self.call({"operation": "templates.use", "name": "Launch", "values": {},
                   "outputPath": "outputs/drafts/launch.md"}, code=2)
        self.assertEqual(self.call({"operation": "templates.get", "name": "Launch"})["entry"]["usage_count"], 1)
        missing = self.call({"operation": "templates.use", "name": "Launch", "values": {"title": "Partial"}})
        self.assertIn("{{audience}}", missing["content"])
        self.assertIn("audience", missing["warning"])

    def test_concurrent_template_consumers_do_not_lose_usage_updates(self):
        self.call({"operation": "templates.save", "name": "Concurrent", "content": "{{value}}"})
        def use(value):
            return self.call({"operation": "templates.use", "name": "Concurrent", "values": {"value": value}})
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as workers:
            values = list(workers.map(use, range(12)))
        self.assertEqual(sorted(value["entry"]["usage_count"] for value in values), list(range(1, 13)))
        self.assertEqual(self.call({"operation": "templates.get", "name": "Concurrent"})["entry"]["usage_count"], 12)

    def test_asset_copy_dedup_archive_and_selection_share_one_store(self):
        source = self.root / "input.png"
        source.write_bytes((PROJECT / "tests/fixtures/easel/image-input.png").read_bytes())
        before = source.read_bytes()
        imported = self.call({"operation": "assets.import", "paths": ["input.png", "missing.png"]})
        self.assertEqual(len(imported["items"]), 1)
        self.assertEqual(len(imported["failures"]), 1)
        item = imported["items"][0]
        self.assertEqual((self.root / item["path"]).read_bytes(), before)
        self.assertEqual(source.read_bytes(), before)
        self.assertEqual(self.call({"operation": "assets.import", "paths": ["input.png"]})["items"][0]["id"], item["id"])
        (self.root / "renamed.png").write_bytes(before)
        renamed = self.call({"operation": "assets.import", "paths": ["renamed.png"]})["items"][0]
        # Asset identity is content plus name, so a renamed copy keeps its own name.
        self.assertNotEqual(renamed["id"], item["id"])
        self.assertEqual(renamed["name"], "renamed.png")
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 2)
        self.call({"operation": "assets.select", "ids": [item["id"]]})
        self.call({"operation": "profiles.create", "name": "Linked"})
        self.call({"operation": "profiles.select", "name": "Linked"})
        self.assertEqual(self.call({"operation": "assets.list"})["selected"], [item["id"]])
        self.call({"operation": "assets.archive", "id": item["id"], "archived": True})
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 1)
        self.assertEqual(self.call({"operation": "assets.list", "archived": True})["total"], 1)
        self.assertTrue((self.root / item["path"]).is_file())
        self.call({"operation": "assets.archive", "id": item["id"], "archived": False})
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 2)

    def test_streaming_import_above_original_upload_limit_and_same_name_preservation(self):
        source = self.root / "large.txt"
        chunk = b"bounded import\n" * 65536
        expected = hashlib.sha256()
        with source.open("wb") as stream:
            for _ in range(60):
                stream.write(chunk)
                expected.update(chunk)
        self.assertGreater(source.stat().st_size, 50 * 1024 * 1024)
        first = self.call({"operation": "assets.import", "paths": ["large.txt"]})["items"][0]
        self.assertEqual(first["sha256"], "sha256:" + expected.hexdigest())
        self.assertEqual(first["byteLength"], source.stat().st_size)
        copied = self.root / first["path"]
        actual = hashlib.sha256()
        with copied.open("rb") as stream:
            for part in iter(lambda: stream.read(1024 * 1024), b""):
                actual.update(part)
        self.assertEqual(actual.hexdigest(), expected.hexdigest())
        source.unlink()
        self.assertEqual(self.call({"operation": "assets.list"})["items"][0], first)
        source.write_text("different bytes, same filename")
        second = self.call({"operation": "assets.import", "paths": ["large.txt", "missing.txt"]})
        self.assertEqual(len(second["failures"]), 1)
        self.assertNotEqual(second["items"][0]["id"], first["id"])
        self.assertNotEqual(second["items"][0]["path"], first["path"])
        self.assertEqual(self.call({"operation": "assets.list"})["total"], 2)
        self.assertEqual(copied.stat().st_size, first["byteLength"])
        self.assertEqual(list(copied.parent.glob("*.tmp")), [])

    def test_workspace_boundaries_and_corrupt_template_index_fail_without_overwriting(self):
        self.call({"operation": "profiles.create", "name": "Safe"})
        self.call({"operation": "profiles.writeFile", "name": "Safe", "filename": "../escape.md",
                   "content": "unsafe"}, code=2)
        with tempfile.TemporaryDirectory(prefix="agent-studio-easel-outside-") as outside:
            external = Path(outside) / "outside.txt"
            external.write_text("private")
            (self.root / "escape.txt").symlink_to(external)
            for path in [str(external), "escape.txt"]:
                result = self.call({"operation": "assets.import", "paths": [path]})
                self.assertEqual(result["items"], [])
                self.assertTrue(result["failures"])
            profiles = self.root / ".easel-studio/profiles"
            (profiles / "Outside").symlink_to(Path(outside), target_is_directory=True)
            self.call({"operation": "profiles.list"}, code=2)
        templates = self.root / ".easel-studio/templates"
        templates.mkdir()
        index = templates / "INDEX.json"
        index.write_text("invalid index")
        self.call({"operation": "templates.save", "name": "Retain", "content": "body"}, code=2)
        self.assertEqual(index.read_text(), "invalid index")


if __name__ == "__main__":
    unittest.main()
