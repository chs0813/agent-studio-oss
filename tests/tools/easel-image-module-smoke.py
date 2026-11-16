"""Run with the execution host's Python (Pillow required); no external accounts."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / "resources/plugins/launch/agent-studio.easel/modules/image_bridge.py"
FIXTURE = ROOT / "tests/fixtures/easel/image-input.png"


class ImageModuleSmoke(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="studio-image-test-")
        self.workspace = Path(self.directory.name)
        shutil.copyfile(FIXTURE, self.workspace / "input.png")
        self.source_hash = hashlib.sha256((self.workspace / "input.png").read_bytes()).hexdigest()

    def tearDown(self):
        self.directory.cleanup()

    def invoke(self, request, *, no_site=False):
        args = [sys.executable, *(["-S"] if no_site else []), str(BRIDGE),
                "--workspace", str(self.workspace)]
        return subprocess.run(args, input=json.dumps(request), capture_output=True, text=True, timeout=20)

    def test_info_and_resize_share_module_and_preserve_input(self):
        from PIL import Image
        info = self.invoke({"operation": "info", "inputPath": "input.png"})
        self.assertEqual(info.returncode, 0, info.stderr)
        before = json.loads(info.stdout)
        self.assertEqual((before["width"], before["height"]), (48, 24))
        self.assertFalse(before["generated"])
        resized = self.invoke({"operation": "resize", "inputPath": "input.png", "outputPath": "outputs/result.png", "width": 24})
        self.assertEqual(resized.returncode, 0, resized.stderr)
        output = json.loads(resized.stdout)
        self.assertEqual(output["moduleHash"], before["moduleHash"])
        self.assertEqual((output["width"], output["height"]), (24, 12))
        self.assertTrue(output["generated"])
        with Image.open(self.workspace / output["path"]) as image:
            self.assertEqual(image.size, (24, 12))
            self.assertEqual(image.getpixel((0, 0)), (215, 70, 53))
        self.assertEqual(hashlib.sha256((self.workspace / "input.png").read_bytes()).hexdigest(), self.source_hash)
        self.assertEqual(output["sha256"], "sha256:" + hashlib.sha256((self.workspace / output["path"]).read_bytes()).hexdigest())

    def test_existing_output_and_source_replacement_are_refused(self):
        for output in ("input.png", "existing.png"):
            shutil.copyfile(FIXTURE, self.workspace / output)
            before = (self.workspace / output).read_bytes()
            result = self.invoke({"operation": "resize", "inputPath": "input.png", "outputPath": output, "width": 24})
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("choose a new filename", result.stderr)
            self.assertEqual((self.workspace / output).read_bytes(), before)

    def test_ratio_and_stretch_follow_original_module(self):
        for ratio, expected in [(True, (12, 6)), (False, (12, 12))]:
            result = self.invoke({"operation": "resize", "inputPath": "input.png", "outputPath": f"ratio-{ratio}.png",
                                  "width": 12, "height": 12, "keepRatio": ratio})
            self.assertEqual(result.returncode, 0, result.stderr)
            output = json.loads(result.stdout)
            self.assertEqual((output["width"], output["height"]), expected)

    def test_missing_input_and_dependency_are_readable_failures(self):
        missing = self.invoke({"operation": "info", "inputPath": "missing.png"})
        self.assertNotEqual(missing.returncode, 0)
        dependency = self.invoke({"operation": "info", "inputPath": "input.png"}, no_site=True)
        self.assertEqual(dependency.returncode, 3)
        self.assertIn("Pillow", dependency.stderr)

    def test_outside_paths_and_symlinks_are_rejected(self):
        with tempfile.TemporaryDirectory(prefix="studio-image-outside-") as other:
            outside = Path(other) / "outside.png"
            shutil.copyfile(FIXTURE, outside)
            for value in (str(outside), "../outside.png"):
                result = self.invoke({"operation": "info", "inputPath": value})
                self.assertNotEqual(result.returncode, 0)
            try:
                (self.workspace / "escape.png").symlink_to(outside)
            except (OSError, NotImplementedError):
                self.skipTest("Host does not allow symlink creation")
            result = self.invoke({"operation": "info", "inputPath": "escape.png"})
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("leaves the execution workspace", result.stderr)
            self.assertEqual(outside.read_bytes(), FIXTURE.read_bytes())


if __name__ == "__main__":
    unittest.main(verbosity=2)
