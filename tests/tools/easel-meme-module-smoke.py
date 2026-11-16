"""Actual original Pillow pixels through the existing workspace image adapter."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
SCRIPT = MODULES / 'vendor/shared/scripts/meme_ops.py'


class MemeModule(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='studio-meme-module-')
        self.root = Path(self.temp.name)
        Image.new('RGB', (720, 450), '#345678').save(self.root / 'input.png')
        self.input_hash = hashlib.sha256((self.root / 'input.png').read_bytes()).hexdigest()
        fonts = [os.environ.get('ORCA_MEME_TEST_FONT', ''),
                 '/System/Library/Fonts/STHeiti Medium.ttc',
                 '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
                 '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
                 str(Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts/msyh.ttc')]
        font = next((Path(p) for p in fonts if p and Path(p).is_file()), None)
        self.assertIsNotNone(font, 'Provide ORCA_MEME_TEST_FONT or an existing usable host font')
        (self.root / 'fonts').mkdir()
        shutil.copyfile(font, self.root / 'fonts/cjk.ttc')

    def tearDown(self):
        self.temp.cleanup()

    def run_image(self, **options):
        return subprocess.run([sys.executable, '-B', str(MODULES / 'image_bridge.py'),
                               '--workspace', str(self.root)],
                              input=json.dumps({'operation': 'meme', 'inputPath': 'input.png',
                                                'outputPath': 'outputs/meme.png', **options}),
                              text=True, capture_output=True, timeout=30)

    def test_all_original_layouts_and_options_match_original_pixels(self):
        for index, layout in enumerate(['overlay', 'top-bar', 'bottom-bar']):
            output = f'outputs/{layout}.png'
            request = {'layout': layout, 'top': '开会了 / Keep Case', 'bottom': '这个需求很简单',
                       'fontPath': 'fonts/cjk.ttc', 'stroke': 2, 'noUpper': True,
                       'barColor': '#223344', 'textColor': 'white', 'outputPath': output}
            result = self.run_image(**request)
            self.assertEqual(result.returncode, 0, result.stderr)
            metadata = json.loads(result.stdout)
            expected = self.root / f'original-{index}.png'
            original = subprocess.run([sys.executable, '-B', str(SCRIPT), 'make',
                                       '-i', str(self.root / 'input.png'), '-o', str(expected),
                                       '--layout', layout, '--top', request['top'],
                                       '--bottom', request['bottom'], '--font',
                                       str(self.root / 'fonts/cjk.ttc'), '--stroke', '2',
                                       '--no-upper', '--bar-color', '#223344',
                                       '--text-color', 'white'], text=True, capture_output=True)
            self.assertEqual(original.returncode, 0, original.stderr)
            actual = self.root / output
            with Image.open(actual) as image, Image.open(expected) as reference:
                self.assertEqual(image.size, reference.size)
                self.assertEqual(image.tobytes(), reference.tobytes())
                self.assertEqual([metadata['width'], metadata['height']], list(image.size))
            self.assertEqual(metadata['sha256'], 'sha256:' + hashlib.sha256(actual.read_bytes()).hexdigest())
            self.assertEqual(metadata['moduleHash'], hashlib.sha256(SCRIPT.read_bytes()).hexdigest())
        self.assertEqual(hashlib.sha256((self.root / 'input.png').read_bytes()).hexdigest(), self.input_hash)

    def test_default_host_font_generates_real_image(self):
        result = self.run_image(top='周一开会', bottom='这个需求很简单')
        self.assertEqual(result.returncode, 0, result.stderr)
        with Image.open(self.root / 'outputs/meme.png') as image:
            self.assertNotEqual(image.tobytes(), Image.open(self.root / 'input.png').tobytes())

    def test_invalid_inputs_paths_and_existing_outputs_are_refused(self):
        for options in [{'top': 'text', 'inputPath': '../outside.png'},
                        {'top': 'text', 'outputPath': 'input.png'},
                        {'top': 'text', 'fontPath': '../outside.ttf'},
                        {'top': 'text', 'stroke': -1}, {'top': 'text', 'workspace': '/other'},
                        {'top': 'text', 'layout': 'unknown'}, {'caption': 'ignored in overlay'}]:
            self.assertNotEqual(self.run_image(**options).returncode, 0)
        self.assertEqual(hashlib.sha256((self.root / 'input.png').read_bytes()).hexdigest(), self.input_hash)
        self.assertEqual(list(self.root.glob('outputs/*')), [])
        (self.root / 'outputs').mkdir(exist_ok=True)
        existing = self.root / 'outputs/meme.png'; existing.write_bytes(b'owned existing file')
        self.assertNotEqual(self.run_image(top='text').returncode, 0)
        self.assertEqual(existing.read_bytes(), b'owned existing file')


if __name__ == '__main__':
    unittest.main()
