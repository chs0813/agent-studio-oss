"""Original supplied-photo layouts through the existing workspace image owner."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / 'resources/plugins/launch/agent-studio.easel/modules/image_bridge.py'
ORIGINAL = BRIDGE.parent / 'vendor/skills/xhs-note-creator/scripts/collage_3x4.py'


class PhotoCollageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-photo-collage-')
        self.addCleanup(self.temp.cleanup)
        self.workspace = Path(self.temp.name).resolve()
        self.names = ['red.png', 'blue.png', 'green.png', 'yellow.png']
        for name, color in zip(self.names, ['red', 'blue', 'lime', 'yellow']):
            Image.new('RGB', (60, 90), color).save(self.workspace / name)
        self.before = {name: (self.workspace / name).read_bytes() for name in self.names}

    def call(self, **fields):
        request = {'operation': 'photo-collage', 'layout': '2v',
                   'inputPaths': self.names[:2], 'outputPath': 'out/result.png', **fields}
        return subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(self.workspace)],
                              input=json.dumps(request), text=True, capture_output=True, timeout=30)

    def test_all_original_layout_pixels_hashes_and_cold_info(self):
        expected = {'2v': [(60, 30), (60, 130)], '2h': [(20, 80), (100, 80)],
                    '3': [(60, 20), (20, 140), (100, 140)],
                    '4': [(20, 30), (100, 30), (20, 130), (100, 130)]}
        colors = [(255, 0, 0), (0, 0, 255), (0, 255, 0), (255, 255, 0)]
        for layout, points in expected.items():
            with self.subTest(layout=layout):
                result = self.call(layout=layout, inputPaths=self.names[:len(points)],
                                   outputPath=f'out/{layout}.png', width=120, height=160, gap=4)
                self.assertEqual(result.returncode, 0, result.stderr)
                value = json.loads(result.stdout)
                output = self.workspace / value['path']
                with Image.open(output) as image:
                    self.assertEqual(image.size, (120, 160))
                    self.assertEqual([image.getpixel(point) for point in points], colors[:len(points)])
                self.assertEqual(value['moduleHash'], hashlib.sha256(ORIGINAL.read_bytes()).hexdigest())
                self.assertEqual(value['sha256'], 'sha256:' + hashlib.sha256(output.read_bytes()).hexdigest())
                baseline = self.workspace / f'original-{layout}.png'
                original = subprocess.run([sys.executable, '-B', str(ORIGINAL), str(baseline),
                    '--layout', layout, '--inputs', *[str(self.workspace / name) for name in self.names[:len(points)]],
                    '--size', '120x160', '--gap', '4'], text=True, capture_output=True, timeout=30)
                self.assertEqual(original.returncode, 0, original.stderr)
                self.assertEqual(output.read_bytes(), baseline.read_bytes())
                reread = subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(self.workspace)],
                                       input=json.dumps({'operation': 'info', 'inputPath': value['path']}),
                                       text=True, capture_output=True, timeout=30)
                self.assertEqual(reread.returncode, 0, reread.stderr)
                self.assertEqual(json.loads(reread.stdout)['sha256'], value['sha256'])
        self.assertEqual({name: (self.workspace / name).read_bytes() for name in self.names}, self.before)

    def test_original_defaults_background_and_exclusive_publication(self):
        result = self.call()
        self.assertEqual(result.returncode, 0, result.stderr)
        value = json.loads(result.stdout)
        self.assertEqual((value['width'], value['height']), (900, 1200))
        output = self.workspace / value['path']
        before = output.read_bytes()
        with Image.open(output) as image:
            self.assertEqual(image.getpixel((0, 599)), (255, 255, 255))
        self.assertNotEqual(self.call().returncode, 0)
        self.assertEqual(output.read_bytes(), before)
        jpeg = self.call(outputPath='out/photo.jpg')
        self.assertEqual(jpeg.returncode, 0, jpeg.stderr)
        self.assertEqual(json.loads(jpeg.stdout)['format'], 'JPEG')

    def test_result_validation_failure_leaves_no_published_output(self):
        with patch.object(sys, 'path', [str(BRIDGE.parent), *sys.path]):
            execute = runpy.run_path(str(BRIDGE))['execute']
            def reject(*_):
                raise ValueError('Invalid completed image')
            with patch.dict(execute.__globals__, {'image_result': reject}):
                with self.assertRaisesRegex(ValueError, 'Invalid completed image'):
                    execute(self.workspace, {'operation': 'resize', 'inputPath': 'red.png',
                                            'outputPath': 'out/result.png', 'width': 60})
        self.assertFalse((self.workspace / 'out/result.png').exists())
        self.assertEqual(list((self.workspace / 'out').glob('.easel-image-*')), [])

    def test_bad_count_geometry_field_and_escape_create_no_output(self):
        cases = [{'layout': '3'}, {'layout': 'unknown'}, {'gap': 160, 'height': 160},
                 {'width': 0}, {'width': 16384, 'height': 16384},
                 {'background': 'invalid'}, {'inputPaths': ['red.png', '../outside.png']},
                 {'inputPaths': ['red.png', str((self.workspace / 'blue.png').resolve())]},
                 {'inputPath': 'red.png'}, {'quality': 10}]
        for fields in cases:
            with self.subTest(fields=fields):
                result = self.call(**fields)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.workspace / 'out/result.png').exists())
        self.assertEqual({name: (self.workspace / name).read_bytes() for name in self.names}, self.before)


if __name__ == '__main__':
    unittest.main()
