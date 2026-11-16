"""Original interactive HTML/PNG and shared publication boundaries."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
OUTLINE = '# 内容策略\n## 选题\n- 热点\n- 痛点\n## 形式\n- 图文\n- 视频\n## 渠道\n- 小红书\n- 抖音\n'


class MindmapSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='agent-studio-mindmap-cli-')
        self.workspace = Path(self.temp.name).resolve()
        self.source = self.workspace / 'outline.md'
        self.source.write_text(OUTLINE, encoding='utf-8')

    def tearDown(self):
        self.temp.cleanup()

    def call(self, fail=False, no_site=False, **fields):
        args = [PYTHON, '-B'] + (['-S'] if no_site else []) + [str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)]
        request = {'operation': 'mindmap.render', 'inputPath': 'outline.md', 'outputPath': 'outputs/脑图.html', **fields}
        result = subprocess.run(args, input=json.dumps(request), text=True, capture_output=True, timeout=65,
                                env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'})
        self.assertEqual(result.returncode, 2 if fail else 0, result.stderr)
        return result.stderr if fail else json.loads(result.stdout)

    def verify(self, result):
        self.assertEqual(result['value']['inputSha256'], 'sha256:' + hashlib.sha256(self.source.read_bytes()).hexdigest())
        self.assertIn('mindmap.py', result['sourceHashes'])
        for value in result['value']['files']:
            path = self.workspace / value['path']
            self.assertEqual(path.stat().st_size, value['byteLength'])
            self.assertEqual('sha256:' + hashlib.sha256(path.read_bytes()).hexdigest(), value['sha256'])
        self.assertEqual(self.source.read_text(), OUTLINE)

    def test_html_without_optional_dependencies(self):
        result = self.call(no_site=True)
        self.verify(result)
        html = (self.workspace / 'outputs/脑图.html').read_text()
        self.assertIn(OUTLINE.strip(), html)
        self.assertIn('markmap-autoloader@0.18', html)
        self.assertEqual(result['value']['files'][0]['mediaType'], 'text/html')
        self.assertTrue(result['value']['requiresNetwork'])

    def test_actual_png(self):
        result = self.call(png=True)
        self.verify(result)
        self.assertEqual([x['mediaType'] for x in result['value']['files']], ['text/html', 'image/png'])
        from PIL import Image
        with Image.open(self.workspace / 'outputs/脑图.png') as image:
            self.assertEqual(image.width, 3200)
            self.assertGreaterEqual(image.height, 2000)

    def test_no_overwrite_either_destination(self):
        (self.workspace / 'outputs').mkdir()
        png = self.workspace / 'outputs/脑图.png'
        png.write_bytes(b'existing user image')
        self.assertIn('already exists', self.call(fail=True, png=True))
        self.assertEqual(png.read_bytes(), b'existing user image')
        self.assertFalse((self.workspace / 'outputs/脑图.html').exists())
        png.unlink()
        self.call()
        before = (self.workspace / 'outputs/脑图.html').read_bytes()
        self.call(fail=True)
        self.assertEqual((self.workspace / 'outputs/脑图.html').read_bytes(), before)

    def test_png_missing_dependency_is_failure_without_partial_export(self):
        self.assertIn('PNG', self.call(fail=True, no_site=True, png=True))
        self.assertFalse((self.workspace / 'outputs/脑图.html').exists())

    def test_paths_and_input_validation(self):
        for fields in [{'inputPath': '../outside.md'}, {'outputPath': '../escape.html'},
                       {'outputPath': '.easel-studio/unsafe.html'}, {'inputPath': 'missing.md'},
                       {'background': 'white;} </style><script>attack</script>'}, {'png': 'yes'}]:
            with self.subTest(fields=fields):
                self.call(fail=True, **fields)
        self.source.write_text('   ')
        self.call(fail=True)

    def test_title_and_script_template_are_data(self):
        self.source.write_text('# 大纲\n- </SCRIPT><script>attack()</script>')
        self.call(title='</title><script>attack()</script>')
        value = (self.workspace / 'outputs/脑图.html').read_text()
        self.assertIn('&lt;/title&gt;', value)
        self.assertNotIn('</SCRIPT><script>', value)
        self.assertIn('Content-Security-Policy', value)

    def test_second_publication_collision_rolls_back_only_our_html(self):
        sys.path.insert(0, str(MODULES))
        import content_mindmap
        from content_paths import ContentPaths
        real_link = os.link
        def link(source, destination):
            if str(destination).endswith('.png'):
                Path(destination).write_bytes(b'concurrent user image')
                raise FileExistsError('Destination was created concurrently')
            return real_link(source, destination)
        def render(_, path):
            Path(path).write_bytes(b'isolated renderer fixture')
            return True
        with patch.object(content_mindmap.mindmap, '_render_png', render), patch('content_export_files.os.link', link):
            with self.assertRaises(FileExistsError):
                content_mindmap.execute(ContentPaths(self.workspace), {'operation': 'mindmap.render',
                    'inputPath': 'outline.md', 'outputPath': 'outputs/脑图.html', 'png': True})
        self.assertFalse((self.workspace / 'outputs/脑图.html').exists())
        self.assertEqual((self.workspace / 'outputs/脑图.png').read_bytes(), b'concurrent user image')


if __name__ == '__main__':
    unittest.main()
