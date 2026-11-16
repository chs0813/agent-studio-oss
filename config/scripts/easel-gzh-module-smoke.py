"""Original公众号 resources, validator and copy preview through the shared content CLI."""
import base64
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths, digest
from content_skills import execute as skills

BODY = '<section><p><span leaf="">保留原文，先核对事实。</span></p></section>'


class GzhModuleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-gzh-')
        self.paths = ContentPaths(Path(self.temp.name))
        self.source = self.paths.workspace / 'article.html'
        self.source.write_text(BODY)

    def tearDown(self):
        self.temp.cleanup()

    def call(self, fields, code=0):
        run = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.paths.workspace)], input=json.dumps({'operation': 'gzh.run',
            'mode': 'validate', 'inputPath': 'article.html', **fields}), text=True,
            capture_output=True, timeout=30)
        self.assertEqual(run.returncode, code, run.stderr)
        return json.loads(run.stdout)['value'] if code == 0 else run.stderr

    def test_original_theme_resources_and_workspace_preparation(self):
        task = skills(self.paths, {'operation': 'skills.prepare', 'name': 'gzh-design',
                                  'input': '将article.md一键排成公众号文章，不发布。'})
        original = MODULES / 'vendor/skills/gzh-design'
        self.assertIn((original / 'SKILL.md').read_text(), task['prompt'])
        names = {ref['filename'] for ref in task['references']}
        for name in ['references/theme-index.md', 'references/theme-generator.md',
                     'references/common-components.md', 'assets/preview-template.html',
                     'scripts/extract_docx.py', 'scripts/validate_gzh_html.py',
                     'scripts/wrap_preview.py', 'scripts/component_lint.py']:
            self.assertIn(name, names)
        for ref in task['references']:
            self.assertEqual(ref['sha256'], 'sha256:' + digest(original / ref['filename']))
        for text in ['gzh.run', 'templates', '不修改', '不发布', '全自动', 'WARNING', 'DOCX']:
            self.assertIn(text, task['prompt'])
        self.assertFalse((self.paths.workspace / 'outputs').exists())

    def test_original_copy_preview_embeds_workspace_images_and_preserves_input(self):
        image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
        (self.paths.workspace / 'pixel.png').write_bytes(image)
        body = BODY.replace('</section>', '<img src="pixel.png" /></section>')
        self.source.write_text(body)
        result = self.call({'mode': 'preview', 'outputPath': 'outputs/article-preview.html'})
        self.assertTrue(result['valid'])
        self.assertEqual(result['errors'], [])
        self.assertEqual(result['warnings'], [])
        self.assertEqual(result['embeddedImages'], 1)
        self.assertEqual(result['inputSha256'], 'sha256:' + digest(self.source))
        file = result['files'][0]
        path = self.paths.workspace / file['path']
        self.assertEqual(file['sha256'], 'sha256:' + digest(path))
        self.assertEqual(file['byteLength'], path.stat().st_size)
        preview = path.read_text()
        self.assertIn('复制到公众号', preview)
        self.assertIn('data:image/png;base64,', preview)
        self.assertIn('Content-Security-Policy', preview)
        self.assertEqual(self.source.read_text(), body)
        self.call({'mode': 'preview', 'outputPath': file['path']}, code=2)

    def test_original_errors_and_warnings_prevent_a_false_ready_preview(self):
        for body in ['<div>无leaf正文</div>', BODY.replace('，', ',')]:
            self.source.write_text(body)
            result = self.call({})
            self.assertFalse(result['valid'])
            self.assertTrue(result['errors'] or result['warnings'])
            self.assertEqual(result['files'], [])
            self.call({'mode': 'preview', 'outputPath': 'outputs/invalid.html'}, code=2)
            self.assertFalse((self.paths.workspace / 'outputs/invalid.html').exists())

    def test_original_docx_extractor_retains_text_and_embedded_image(self):
        document = self.paths.workspace / 'source.docx'
        image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
        with zipfile.ZipFile(document, 'w') as archive:
            archive.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>原始记录保留3项信息。</w:t></w:r></w:p><w:p><w:r><a:blip r:embed="image1" /></w:r></w:p></w:body></w:document>')
            archive.writestr('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="image1" Target="media/pixel.png" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" /></Relationships>')
            archive.writestr('word/media/pixel.png', image)
        before = digest(document)
        output = self.paths.workspace / 'normalized.md'
        script = MODULES / 'vendor/skills/gzh-design/scripts/extract_docx.py'
        run = subprocess.run([sys.executable, '-B', str(script), str(document), '-o', str(output)],
                             text=True, capture_output=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn('原始记录保留3项信息。', output.read_text())
        self.assertIn('images/01-pixel.png', output.read_text())
        self.assertEqual((self.paths.workspace / 'images/01-pixel.png').read_bytes(), image)
        self.assertEqual(digest(document), before)

    def test_obfuscated_script_links_and_active_svg_cannot_enter_the_preview(self):
        for extra in ['<a href="java&#x09;script:alert(1)"><span leaf="">链接</span></a>',
                      '<svg><a xlink:href="javascript:alert(1)"></a></svg>']:
            self.source.write_text(BODY.replace('</section>', extra + '</section>'))
            self.call({'mode': 'preview', 'outputPath': 'outputs/unsafe.html'}, code=2)

    def test_workspace_and_active_content_boundaries(self):
        outside = Path(self.temp.name).parent / (self.paths.workspace.name + '-outside.png')
        outside.write_bytes(b'secret')
        try:
            self.source.write_text(BODY.replace('</section>', f'<img src="{outside}" /></section>'))
            self.call({'mode': 'preview', 'outputPath': 'outputs/leak.html'}, code=2)
            self.source.write_text(BODY.replace('<p>', '<p onclick="alert(1)">'))
            self.call({'mode': 'preview', 'outputPath': 'outputs/active.html'}, code=2)
            self.source.write_text(BODY)
            self.call({'mode': 'preview', 'outputPath': '../escape.html'}, code=2)
        finally:
            outside.unlink()


if __name__ == '__main__':
    unittest.main()
