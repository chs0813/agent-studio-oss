"""Reuse existing crop for the original edge-watermark helper; no second implementation."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
SCRIPT = MODULES / 'vendor/skills/xhs-note-creator/scripts/crop_watermark.py'


def inputs(root):
    image = Image.new('RGB', (300, 400))
    image.putdata([(x % 256, y % 256, (x + y) % 256) for y in range(400) for x in range(300)])
    image.save(root / 'source.png')
    image.save(root / 'source.jpg', quality=96)
    image.save(root / 'source.webp', quality=96)
    image.convert('RGBA').save(root / 'source-alpha.png')
    image.quantize(colors=32).save(root / 'source-palette.png')


class EdgeCropTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        inputs(self.root)

    def image_call(self, request, *, success=True):
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'image_bridge.py'), '--workspace', str(self.root)],
                                input=json.dumps(request), text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0 if success else 2, result.stderr)
        return json.loads(result.stdout) if success else result.stderr

    def test_existing_crop_matches_original_edge_and_box_pixels_in_supported_formats(self):
        crops = [('bottom', [0, 0, 300, 360]), ('top', [0, 40, 300, 400]),
                 ('left', [40, 0, 300, 400]), ('right', [0, 0, 260, 400]), ('box', [20, 30, 280, 370])]
        for name in ['source.png', 'source.jpg', 'source.webp', 'source-alpha.png', 'source-palette.png']:
            source = self.root / name
            before = source.read_bytes()
            for edge, box in crops:
                with self.subTest(source=name, edge=edge):
                    suffix = source.suffix
                    reference = self.root / f'reference-{source.stem}-{edge}{suffix}'
                    args = ['--box', *map(str, box)] if edge == 'box' else ['--edge', edge, '--pixels', '40']
                    original = subprocess.run([sys.executable, '-B', str(SCRIPT), str(source), str(reference), *args],
                                              capture_output=True, text=True, timeout=30)
                    self.assertEqual(original.returncode, 0, original.stderr)
                    output = f'outputs/{source.stem}-{edge}{suffix}'
                    result = self.image_call({'operation': 'crop', 'inputPath': name, 'outputPath': output, 'box': box, 'quality': 92})
                    actual = self.root / output
                    with Image.open(reference) as expected, Image.open(actual) as generated:
                        self.assertEqual(generated.size, expected.size)
                        self.assertEqual(generated.mode, expected.mode)
                        self.assertEqual(generated.format, expected.format)
                        self.assertEqual(generated.tobytes(), expected.tobytes())
                    self.assertEqual(result['sha256'], 'sha256:' + hashlib.sha256(actual.read_bytes()).hexdigest())
                    recovered = self.image_call({'operation': 'info', 'inputPath': output})
                    self.assertEqual(recovered['sha256'], result['sha256'])
                    self.assertEqual(source.read_bytes(), before)

    def test_existing_crop_refuses_invalid_geometry_source_replacement_and_overwrite(self):
        request = {'operation': 'crop', 'inputPath': 'source.png', 'outputPath': 'outputs/cropped.png',
                   'box': [0, 0, 300, 360], 'quality': 92}
        for box in [[0, 0, 300, 0], [0, 400, 300, 400], [-1, 0, 300, 360], [0, 0, 301, 400]]:
            self.image_call({**request, 'box': box}, success=False)
            self.assertFalse((self.root / 'outputs/cropped.png').exists())
        self.image_call({**request, 'outputPath': 'source.png'}, success=False)
        self.image_call(request)
        before = (self.root / 'outputs/cropped.png').read_bytes()
        self.image_call(request, success=False)
        self.assertEqual((self.root / 'outputs/cropped.png').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
