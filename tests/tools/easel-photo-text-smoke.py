"""Original photo text bytes, exact geometry and safe failure at the image owner."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
SCRIPT = MODULES / 'vendor/skills/xhs-note-creator/scripts/text_on_image.py'
sys.path.insert(0, str(MODULES))
import media_fonts
import image_photo_text


class PhotoTextTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        Image.new('RGB', (900, 1200), '#637f95').save(self.root / 'source.png')

    def request(self, **extra):
        return {'operation': 'photo-text', 'inputPath': 'source.png', 'outputPath': 'outputs/card.png',
                'text': '先看真实材料\n再做清楚表达', **extra}

    def call(self, request, *, success=True):
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'image_bridge.py'), '--workspace', str(self.root)],
                                input=json.dumps(request), capture_output=True, text=True, timeout=30)
        if success:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / request['outputPath']).exists())
        return result.stderr

    def test_three_positions_are_byte_identical_to_original_for_exact_ratio_inputs(self):
        font = media_fonts.resolve_font(runpy.run_path(str(SCRIPT))['DEFAULT_FONT_CANDIDATES'])
        before = (self.root / 'source.png').read_bytes()
        for position in ['top', 'center', 'bottom']:
            with self.subTest(position=position):
                output = f'outputs/{position}.png'
                self.call(self.request(position=position, outputPath=output))
                reference = self.root / f'original-{position}.png'
                result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(self.root / 'source.png'), str(reference),
                                         '--text', self.request()['text'], '--position', position, '--font', font],
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual((self.root / output).read_bytes(), reference.read_bytes())
        self.assertEqual((self.root / 'source.png').read_bytes(), before)

    def test_near_ratio_original_counterexample_becomes_exact_without_resizing(self):
        Image.new('RGB', (301, 400), '#aaa391').save(self.root / 'source.png')
        original = runpy.run_path(str(SCRIPT))['fit_aspect'](Image.new('RGB', (301, 400)), '3:4')
        self.assertEqual(original.size, (301, 400))
        self.call(self.request(text='确认材料', size=32, padding=24))
        with Image.open(self.root / 'outputs/card.png') as result:
            self.assertEqual(result.size, (300, 400))

    def test_empty_fit_and_backdrop_preserve_original_uncropped_jpeg(self):
        Image.new('RGB', (800, 500), '#61696f').save(self.root / 'source.png')
        value = self.call(self.request(fit='', background='', outputPath='outputs/card.jpg', text='仅一句'))
        self.assertEqual((value['width'], value['height']), (800, 500))
        self.assertEqual(value['format'], 'JPEG')
        self.assertEqual(value['sha256'], 'sha256:' + hashlib.sha256((self.root / 'outputs/card.jpg').read_bytes()).hexdigest())
        font = media_fonts.resolve_font(runpy.run_path(str(SCRIPT))['DEFAULT_FONT_CANDIDATES'])
        reference = self.root / 'original.jpg'
        original = subprocess.run([sys.executable, '-B', str(SCRIPT), str(self.root / 'source.png'), str(reference),
                                   '--text', '仅一句', '--fit', '', '--bg', '', '--font', font], capture_output=True, text=True)
        self.assertEqual(original.returncode, 0, original.stderr)
        self.assertEqual((self.root / 'outputs/card.jpg').read_bytes(), reference.read_bytes())

    def test_bad_font_geometry_or_quality_never_publishes(self):
        (self.root / 'fake.ttf').write_text('not a font')
        for change in [{'fontPath': 'fake.ttf'}, {'size': 2000}, {'padding': 600},
                       {'color': 'not-hex'}, {'fit': '0:4'}, {'quality': 50}]:
            with self.subTest(change=change):
                self.call(self.request(**change), success=False)

    def test_budget_rejects_before_output_and_missing_fonts_use_existing_provisioner(self):
        args = SimpleNamespace(input=str(self.root / 'source.png'), output=str(self.root / 'direct.png'),
                               text='核对材料', position='bottom', size=72, padding=48,
                               color='#FFFFFF', background='#000000AA', fit='3:4', font=None)
        with patch.object(Image, 'MAX_IMAGE_PIXELS', 1_500_000):
            with self.assertRaisesRegex(ValueError, 'pixel budget'):
                image_photo_text.render(args)
        self.assertFalse(Path(args.output).exists())
        font = media_fonts.resolve_font(runpy.run_path(str(SCRIPT))['DEFAULT_FONT_CANDIDATES'])
        with patch.object(media_fonts, 'usable', return_value=False), patch.object(media_fonts, 'provision_font', return_value=font) as provision:
            image_photo_text.render(args)
            provision.assert_called_once_with()
        self.assertTrue(Path(args.output).is_file())


if __name__ == '__main__':
    unittest.main()
