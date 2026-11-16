"""Original comparison card presets, auto full page and task template through content owner."""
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
SOURCE_TEMPLATE = MODULES / 'vendor/skills/comparison-card/references/comparison-template.html'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
DOCUMENT = runpy.run_path(str(Path(__file__).with_name('easel-comparison-fixtures.py')))['document']
CASES = [('weibo', 'table', 1080), ('xiaohongshu', 'versus', 1440), ('wechat', 'pros_cons', 1920), ('auto', 'table', 2160)]


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.workspace = Path(folder.name)
        for size, layout, height in CASES:
            (self.workspace / (size + '.html')).write_text(DOCUMENT(size, layout, winner=True, template=SOURCE_TEMPLATE))
        (self.workspace / 'sparse.html').write_text(DOCUMENT(sparse=True, template=SOURCE_TEMPLATE))

    def call(self, **options):
        request = {'operation': 'cards.run', 'mode': 'render', 'variant': 'comparison', 'size': 'xiaohongshu', 'inputPath': 'xiaohongshu.html', 'outputDirectory': 'outputs/对比图', 'style': 'swiss', 'scale': 1, **options}
        return subprocess.run([PYTHON, str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps(request), text=True, capture_output=True, timeout=90)

    def test_original_three_layouts_presets_and_auto_full_page(self):
        for size, layout, height in CASES:
            with self.subTest(size=size, layout=layout):
                source = (self.workspace / (size + '.html')).read_bytes()
                response = self.call(size=size, inputPath=size + '.html', outputDirectory='outputs/' + size)
                self.assertEqual(response.returncode, 0, response.stderr)
                value = json.loads(response.stdout)['value']
                self.assertEqual(value['status'], 'passed', value['audits'])
                self.assertEqual(value['size'], size)
                original = self.workspace / (size + '.png')
                subprocess.run([PYTHON, str(MODULES / 'vendor/shared/scripts/render_card.py'), '--html', str(self.workspace / (size + '.html')), '--width', '1080', '--height', str(1440 if size == 'auto' else height), '--scale', '1', '--full-page', '--out', str(original)], check=True, capture_output=True, timeout=60)
                png = self.workspace / ('outputs/' + size + '/comparison.png')
                with Image.open(png) as image, Image.open(original) as expected:
                    self.assertEqual(image.size, (1080, height))
                    self.assertEqual(image.convert('RGBA').tobytes(), expected.convert('RGBA').tobytes())
                self.assertEqual((self.workspace / (size + '.html')).read_bytes(), source)
                self.assertEqual(self.call(size=size, inputPath=size + '.html', outputDirectory='outputs/' + size).returncode, 2)

    def test_sparse_comparison_rejected_without_publication(self):
        response = self.call(inputPath='sparse.html')
        self.assertEqual(response.returncode, 0, response.stderr)
        value = json.loads(response.stdout)['value']
        self.assertEqual(value['status'], 'rejected')
        self.assertEqual(value['artifacts'], [])
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_wrong_size_and_foreign_variant_size_rejected(self):
        for options in [{'size': 'unknown'}, {'variant': 'quote'}, {'variant': 'poster'}, {'variant': 'xiaohongshu'}]:
            self.assertEqual(self.call(**options).returncode, 2)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_original_task_template_provenance_and_call_guide(self):
        response = subprocess.run([PYTHON, str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps({'operation': 'skills.prepare', 'name': 'comparison-card', 'input': '使用我提供的两款商品参数做对比图，不虚构来源。'}), text=True, capture_output=True, timeout=30)
        self.assertEqual(response.returncode, 0, response.stderr)
        prompt = json.loads(response.stdout)['value']['prompt']
        for text in ['comparison-template.html', 'easel_cards', 'comparison', 'weibo', 'wechat', 'auto', '2 个来源', 'card-design', 'EASEL-META.md']:
            self.assertIn(text, prompt)


if __name__ == '__main__':
    unittest.main()
