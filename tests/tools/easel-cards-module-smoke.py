"""Original card rendering and audit through the existing content facade."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
FIXTURES = runpy.run_path(str(Path(__file__).with_name('easel-card-fixtures.py')))


class CardTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.workspace = Path(self.folder.name)
        for name, variant, count, sparse in [('quote', 'quote', 1, False), ('cards', 'xiaohongshu', 3, False), ('sparse', 'xiaohongshu', 3, True)]:
            (self.workspace / f'{name}.html').write_text(FIXTURES['document'](variant, count, sparse), encoding='utf-8')

    def call(self, **options):
        request = {'operation': 'cards.run', 'mode': 'render', 'variant': 'quote', 'inputPath': 'quote.html', 'outputDirectory': 'outputs/卡片验收', 'style': 'swiss', **options}
        return subprocess.run([PYTHON, str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps(request), text=True, capture_output=True, timeout=90)

    def value(self, response):
        self.assertEqual(response.returncode, 0, response.stderr)
        return json.loads(response.stdout)['value']

    def test_quote_original_dimensions_and_audit(self):
        from PIL import Image
        source = (self.workspace / 'quote.html').read_bytes()
        result = self.value(self.call())
        self.assertEqual(result['status'], 'passed')
        self.assertEqual(len(result['artifacts']), 2)
        image = self.workspace / result['artifacts'][0]['path']
        with Image.open(image) as rendered:
            self.assertEqual(rendered.size, (3200, 1800))
        original = runpy.run_path(str(MODULES / 'vendor/skills/card-design/scripts/card_audit.py'))['analyze'](str(image))
        original = json.loads(json.dumps(original))
        self.assertEqual({k: v for k, v in result['audits'][0].items() if k != 'file'}, {k: v for k, v in original.items() if k != 'file'})
        self.assertEqual((self.workspace / 'quote.html').read_bytes(), source)
        self.assertEqual(result['inputSha256'], 'sha256:' + hashlib.sha256(source).hexdigest())

    def test_multi_card_actual_outputs_and_standalone_audit(self):
        from PIL import Image
        result = self.value(self.call(variant='xiaohongshu', inputPath='cards.html'))
        self.assertEqual(result['status'], 'passed')
        self.assertEqual(len(result['audits']), 3)
        images = [a['path'] for a in result['artifacts'] if a['mediaType'] == 'image/png']
        self.assertEqual(len(images), 3)
        for name in images:
            with Image.open(self.workspace / name) as image:
                self.assertEqual(image.size, (2160, 2880))
        response = self.call(mode='audit', inputPaths=images)
        audited = self.value(response)
        self.assertEqual(audited['status'], 'passed')
        self.assertEqual(audited['audits'], result['audits'])

    def test_failed_original_audit_returns_report_without_publication(self):
        result = self.value(self.call(variant='xiaohongshu', inputPath='sparse.html'))
        self.assertEqual(result['status'], 'rejected')
        self.assertTrue(any(a['problems'] for a in result['audits']))
        self.assertEqual(result['artifacts'], [])
        self.assertFalse((self.workspace / 'outputs/卡片验收').exists())

    def test_invalid_workspace_paths_and_parameters(self):
        for options in [{'inputPath': '../outside.html'}, {'outputDirectory': '../outside'}, {'style': 'invented'}, {'scale': 0}, {'variant': 'poster'}]:
            with self.subTest(options=options):
                self.assertEqual(self.call(**options).returncode, 2)
        self.assertFalse((self.workspace / 'outputs/卡片验收').exists())

    def test_existing_card_and_report_are_not_overwritten(self):
        result = self.value(self.call(scale=1))
        before = {a['path']: (self.workspace / a['path']).read_bytes() for a in result['artifacts']}
        rejected = self.call(scale=1)
        self.assertEqual(rejected.returncode, 2)
        self.assertIn('exists', rejected.stderr)
        self.assertEqual({name: (self.workspace / name).read_bytes() for name in before}, before)

    def test_renderer_pixels_match_original_script(self):
        from PIL import Image
        result = self.value(self.call(scale=1))
        expected = self.workspace / 'expected.png'
        response = subprocess.run([PYTHON, str(MODULES / 'vendor/shared/scripts/render_card.py'), '--html', str(self.workspace / 'quote.html'), '--out', str(expected), '--full-page', '--width', '1600', '--height', '900', '--scale', '1'], text=True, capture_output=True, timeout=60)
        self.assertEqual(response.returncode, 0, response.stderr)
        with Image.open(expected) as original, Image.open(self.workspace / result['artifacts'][0]['path']) as exported:
            self.assertEqual(original.convert('RGB').tobytes(), exported.convert('RGB').tobytes())

    def test_task_ready_contains_complete_design_resources(self):
        for name in ['card-design', 'card-quote', 'card-xiaohongshu']:
            response = self.call(operation='skills.prepare', name=name, input='使用瑞士极简，保留事实和来源，渲染并审计卡片。')
            result = self.value(response)
            for text in ['瑞士极简', 'easel_cards', 'styles.md', 'layout-laws.md', 'card_audit.py']:
                self.assertIn(text, result['prompt'])
            self.assertGreaterEqual(len(result['references']), 8)


if __name__ == '__main__':
    unittest.main()
