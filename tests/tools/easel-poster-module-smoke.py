"""Original marketing poster through the existing content owner, with real pixels."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
DOCUMENT = runpy.run_path(str(Path(__file__).with_name('easel-poster-fixtures.py')))['document']


class PosterTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.workspace = Path(folder.name)
        for name, sparse in [('poster', False), ('sparse', True)]:
            (self.workspace / (name + '.html')).write_text(DOCUMENT(sparse), encoding='utf-8')

    def call(self, **options):
        request = {'operation': 'cards.run', 'mode': 'render', 'variant': 'poster', 'inputPath': 'poster.html', 'outputDirectory': 'outputs/海报', 'style': 'swiss', **options}
        return subprocess.run([PYTHON, str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps(request), text=True, capture_output=True, timeout=90)

    def test_original_dimensions_pixels_audit_and_no_overwrite(self):
        source = (self.workspace / 'poster.html').read_bytes()
        for scale in [1, 2]:
            response = self.call(scale=scale, outputDirectory=f'outputs/海报{scale}')
            self.assertEqual(response.returncode, 0, response.stderr)
            value = json.loads(response.stdout)['value']
            self.assertEqual(value['status'], 'passed')
            png = self.workspace / f'outputs/海报{scale}/poster.png'
            self.assertEqual(value['inputSha256'], 'sha256:' + hashlib.sha256(source).hexdigest())
            original = self.workspace / f'original{scale}.png'
            subprocess.run([PYTHON, str(MODULES / 'vendor/shared/scripts/render_card.py'), '--html', str(self.workspace / 'poster.html'), '--full-page', '--width', '1080', '--height', '1920', '--scale', str(scale), '--out', str(original)], check=True, capture_output=True, timeout=60)
            with Image.open(png) as image, Image.open(original) as expected:
                self.assertEqual(image.size, (1080 * scale, 1920 * scale))
                self.assertEqual(image.convert('RGBA').tobytes(), expected.convert('RGBA').tobytes())
            analyze = runpy.run_path(str(MODULES / 'vendor/skills/card-design/scripts/card_audit.py'))['analyze']
            audit = json.loads(json.dumps(analyze(str(png))))
            self.assertEqual({k: v for k, v in value['audits'][0].items() if k != 'file'}, {k: v for k, v in audit.items() if k != 'file'})
            self.assertEqual(self.call(scale=scale, outputDirectory=f'outputs/海报{scale}').returncode, 2)
        self.assertEqual((self.workspace / 'poster.html').read_bytes(), source)

    def test_sparse_poster_rejected_without_publication(self):
        response = self.call(inputPath='sparse.html')
        self.assertEqual(response.returncode, 0, response.stderr)
        value = json.loads(response.stdout)['value']
        self.assertEqual(value['status'], 'rejected')
        self.assertEqual(value['artifacts'], [])
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_original_task_resources_and_native_guide(self):
        response = subprocess.run([PYTHON, str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps({'operation': 'skills.prepare', 'name': 'poster-hero', 'input': '制作溪光阅读灯营销海报，采用瑞士极简。'}), text=True, capture_output=True, timeout=30)
        self.assertEqual(response.returncode, 0, response.stderr)
        prompt = json.loads(response.stdout)['value']['prompt']
        for text in ['easel_cards', 'poster', '1080×1920', 'SVG', 'card-design', 'EASEL-META.md']:
            self.assertIn(text, prompt)


if __name__ == '__main__':
    unittest.main()
