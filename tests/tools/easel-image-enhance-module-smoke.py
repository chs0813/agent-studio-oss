"""Original enhancement pixels and reports through the existing image facade."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)


class EnhanceSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.workspace = Path(self.temporary.name)
        image = Image.new('RGB', (48, 32))
        image.putdata([((x * 17 + y * 11) % 170 + 30, (x * 7 + y * 19) % 120 + 40, (x * 13 + y * 3) % 100 + 50) for y in range(32) for x in range(48)])
        image.save(self.workspace / 'input.png')
        self.source_hash = hashlib.sha256((self.workspace / 'input.png').read_bytes()).hexdigest()

    def call(self, **options):
        return subprocess.run([PYTHON, str(MODULES / 'image_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps({'operation': 'enhance', 'inputPath': 'input.png', 'outputPath': 'outputs/result.png', **options}), text=True, capture_output=True, timeout=60)

    def value(self, response):
        self.assertEqual(response.returncode, 0, response.stderr)
        result = json.loads(response.stdout)
        self.assertEqual(result['module'], 'easel.image_ops')
        self.assertEqual(result['moduleHash'], hashlib.sha256((MODULES / 'vendor/shared/scripts/img_enhance.py').read_bytes()).hexdigest())
        output = self.workspace / result['path']
        self.assertEqual(result['byteLength'], output.stat().st_size)
        self.assertEqual(result['sha256'], 'sha256:' + hashlib.sha256(output.read_bytes()).hexdigest())
        self.assertEqual(result['enhancement']['sourceSha256'], 'sha256:' + self.source_hash)
        self.assertEqual(result['enhancement']['originalWidth'], 48)
        self.assertEqual(result['enhancement']['originalHeight'], 32)
        self.assertEqual(hashlib.sha256((self.workspace / 'input.png').read_bytes()).hexdigest(), self.source_hash)
        return result

    def test_default_lanczos_scale_and_original_report(self):
        result = self.value(self.call())
        self.assertEqual((result['width'], result['height']), (96, 64))
        self.assertIn('放大x2', result['enhancement']['report'])
        self.assertIn('48x32→96x64', result['enhancement']['report'])
        self.assertFalse(result['enhancement']['denoiseRequested'])

    def test_auto_and_explicit_controls_match_original_pixels(self):
        import runpy
        from types import SimpleNamespace
        for index, controls in enumerate([{'scale': 1, 'auto': True}, {'scale': 0.9999999}, {'scale': 1.5, 'autocontrast': True, 'sharpen': 1.5, 'contrast': 1.2, 'saturation': 0.7}]):
            with self.subTest(controls=controls):
                result = self.value(self.call(outputPath=f'outputs/{index}.png', **controls))
                original = runpy.run_path(str(MODULES / 'vendor/shared/scripts/img_enhance.py'))
                expected = self.workspace / f'expected-{index}.png'
                args = {'input': str(self.workspace / 'input.png'), 'output': str(expected), 'scale': 2, 'denoise': False, 'auto': False, 'autocontrast': False, 'sharpen': None, 'contrast': None, 'saturation': None, **controls}
                self.assertEqual(original['cmd_enhance'](SimpleNamespace(**args)), 0)
                with Image.open(expected) as reference, Image.open(self.workspace / result['path']) as actual:
                    self.assertEqual(actual.tobytes(), reference.tobytes())

    def test_actual_opencv_denoise(self):
        result = self.value(self.call(scale=1, denoise=True))
        self.assertTrue(result['enhancement']['denoiseRequested'])
        self.assertTrue(result['enhancement']['denoiseApplied'])
        self.assertIn('去噪', result['enhancement']['report'])
        with Image.open(self.workspace / 'input.png') as before, Image.open(self.workspace / result['path']) as after:
            self.assertNotEqual(before.tobytes(), after.tobytes())

    def test_missing_opencv_is_not_reported_as_applied(self):
        from unittest.mock import patch
        sys.path.insert(0, str(MODULES))
        from image_enhancement import render
        with patch.dict(sys.modules, {'cv2': None}):
            result = render(self.workspace / 'input.png', self.workspace / 'skipped.png', {'scale': 1, 'denoise': True})
        self.assertTrue(result['denoiseRequested'])
        self.assertFalse(result['denoiseApplied'])
        self.assertIn('已跳过', result['report'])
        self.assertIn('无 OpenCV', result['diagnostics'])

    def test_formats_and_no_overwrite(self):
        for suffix, media_type in [('jpg', 'image/jpeg'), ('webp', 'image/webp')]:
            result = self.value(self.call(outputPath='outputs/result.' + suffix, auto=True))
            self.assertEqual(result['mediaType'], media_type)
            self.assertNotEqual(self.call(outputPath=result['path']).returncode, 0)

    def test_parent_symlink_swap_is_rejected_before_export(self):
        from unittest.mock import patch
        sys.path.insert(0, str(MODULES))
        from image_bridge import execute
        root = self.workspace.resolve()
        original_mkdir = Path.mkdir
        with tempfile.TemporaryDirectory() as outside:
            foreign = Path(outside).resolve()
            def swap_parent(path, *args, **kwargs):
                if path == root / 'new':
                    if not path.exists():
                        path.symlink_to(foreign, target_is_directory=True)
                    return None
                return original_mkdir(path, *args, **kwargs)
            with patch.object(Path, 'mkdir', swap_parent):
                with self.assertRaisesRegex(ValueError, 'Output directory'):
                    execute(root, {'operation': 'enhance', 'inputPath': 'input.png', 'outputPath': 'new/result.png'})
            self.assertFalse(list(foreign.iterdir()))

    def test_extreme_scale_returns_a_readable_size_error(self):
        result = self.call(scale=1e308)
        self.assertEqual(result.returncode, 2)
        self.assertIn('dimensions', result.stderr)

    def test_bad_paths_and_parameters(self):
        for fields in [{'inputPath': '../outside.png'}, {'outputPath': '../outside.png'}, {'outputPath': 'input.png'}, {'scale': -1}, {'scale': 0}, {'scale': 1000}, {'sharpen': -1}, {'contrast': -1}, {'saturation': -1}]:
            self.assertNotEqual(self.call(**fields).returncode, 0)


if __name__ == '__main__':
    unittest.main()
