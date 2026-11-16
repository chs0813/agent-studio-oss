"""Original image operations through the workspace-bound public JSON CLI."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / "resources/plugins/launch/agent-studio.easel/modules/image_bridge.py"


class ImageEditingSmoke(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="studio-image-editing-")
        self.workspace = Path(self.directory.name)
        Image.new("RGB", (96, 48), "red").save(self.workspace / "input.png")
        Image.new("RGB", (96, 48), "blue").save(self.workspace / "second.png")
        self.original = (self.workspace / "input.png").read_bytes()

    def tearDown(self):
        self.directory.cleanup()

    def invoke(self, fields):
        return subprocess.run(
            [sys.executable, str(BRIDGE), "--workspace", str(self.workspace)],
            input=json.dumps(fields), capture_output=True, text=True, check=False,
        )

    def test_original_operations_produce_real_images(self):
        cases = [
            ({"operation": "crop", "box": [0, 0, 48, 24]}, "png", (48, 24)),
            ({"operation": "pad", "ratio": "1:1"}, "png", (96, 96)),
            ({"operation": "convert", "format": "webp"}, "webp", (96, 48)),
            ({"operation": "compress", "maxKb": 10}, "jpg", (96, 48)),
            ({"operation": "watermark", "text": "Studio", "size": 16, "margin": 2}, "png", (96, 48)),
            ({"operation": "round", "radius": 12}, "png", (96, 48)),
            ({"operation": "thumbnail", "size": 32}, "png", (32, 16)),
            ({"operation": "collage", "inputPaths": ["input.png", "second.png"],
              "grid": "2x1", "gap": 4}, "png", (204, 56)),
        ]
        for fields, suffix, dimensions in cases:
            with self.subTest(operation=fields["operation"]):
                request = {"outputPath": f"out/{fields['operation']}.{suffix}", **fields}
                if fields["operation"] != "collage":
                    request["inputPath"] = "input.png"
                process = self.invoke(request)
                self.assertEqual(process.returncode, 0, process.stderr)
                result = json.loads(process.stdout)
                output = self.workspace / result["path"]
                data = output.read_bytes()
                self.assertEqual(result["sha256"], "sha256:" + hashlib.sha256(data).hexdigest())
                self.assertEqual(result["byteLength"], len(data))
                self.assertEqual((result["width"], result["height"]), dimensions)
                self.assertTrue(result["generated"])
                with Image.open(output) as image:
                    self.assertEqual(image.size, dimensions)
                    if fields["operation"] == "round":
                        self.assertEqual(image.getpixel((0, 0))[3], 0)
                        self.assertEqual(image.getpixel((48, 24))[3], 255)
                    if fields["operation"] == "watermark":
                        self.assertNotEqual(image.convert("RGB").tobytes(), Image.open(self.workspace / "input.png").tobytes())
                self.assertEqual((self.workspace / "input.png").read_bytes(), self.original)

    def test_output_and_auxiliary_paths_cannot_escape_or_overwrite(self):
        invalid = [
            {"operation": "thumbnail", "outputPath": "input.png"},
            {"operation": "thumbnail", "outputPath": "../outside.png"},
            {"operation": "watermark", "imagePath": "../outside.png"},
            {"operation": "watermark", "text": "Studio", "fontPath": "/etc/passwd"},
            {"operation": "collage", "inputPaths": ["input.png", "../outside.png"]},
            {"operation": "round", "outputPath": "wrong.jpg"},
            {"operation": "pad", "ratio": "1:0"},
            {"operation": "thumbnail", "size": True},
            {"operation": "thumbnail", "size": None},
            {"operation": "convert", "format": "webp", "outputPath": "wrong.png"},
            {"operation": "pad", "ratio": "0.00000001:1"},
            {"operation": "collage", "inputPaths": ["input.png"], "grid": "99x99", "cellWidth": 16384},
            {"operation": "thumbnail", "size": 20, "workspace": "/elsewhere"},
        ]
        for fields in invalid:
            with self.subTest(fields=fields):
                request = {"inputPath": "input.png", "outputPath": "result.png", **fields}
                if fields["operation"] == "collage":
                    del request["inputPath"]
                result = self.invoke(request)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual((self.workspace / "input.png").read_bytes(), self.original)
                self.assertFalse((self.workspace / "result.png").exists())
        self.assertFalse(list(self.workspace.glob(".easel-image-*")))


if __name__ == "__main__":
    unittest.main()
