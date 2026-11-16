"""Actual shared CLI exports, original source fidelity and publication boundaries."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)


class DocumentSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-documents-cli-')
        self.workspace = Path(self.temp.name).resolve()
        (self.workspace / 'notes').mkdir()
        shutil.copyfile(ROOT / 'tests/fixtures/easel/image-input.png', self.workspace / 'notes/picture.png')
        self.source = self.workspace / 'notes/draft.md'
        self.source.write_bytes(('# 文稿验收\r\n\r\n## 图表和代码\r\n\r\n中文正文 **加粗**，`code`。\r\n\r\n'
            '> 引用内容\r\n\r\n- 第一项\r\n- 第二项\r\n\r\n'
            '| 指标 | 值 |\r\n| --- | --- |\r\n| 课程 | 299元 |\r\n\r\n'
            '```python\r\nprint("原始代码")\r\n```\r\n\r\n![工作区图片](picture.png)\r\n').encode('utf-8'))

    def tearDown(self):
        self.temp.cleanup()

    def call(self, fail=False, python=PYTHON, no_site=False, extra_env=None, **fields):
        args = [python, '-B'] + (['-S'] if no_site else []) + [str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)]
        request = {'operation': 'documents.convert', 'inputPath': 'notes/draft.md', **fields}
        result = subprocess.run(args, input=json.dumps(request), text=True, capture_output=True, timeout=40,
            env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', **(extra_env or {})})
        self.assertEqual(result.returncode, 2 if fail else 0, result.stderr)
        return result.stderr if fail else json.loads(result.stdout)

    def test_three_actual_formats_and_immutable_source_and_image(self):
        source, image = self.source.read_bytes(), (self.workspace / 'notes/picture.png').read_bytes()
        for kind, signature in [('html', b'<!DOCTYPE html>'), ('pdf', b'%PDF'), ('png', b'\x89PNG')]:
            output = 'outputs/topic/document.' + kind
            result = self.call(outputPath=output)
            value = result['value']
            data = (self.workspace / output).read_bytes()
            self.assertTrue(data.startswith(signature))
            self.assertGreater(len(data), 1000)
            self.assertEqual(value['file']['sha256'], 'sha256:' + hashlib.sha256(data).hexdigest())
            self.assertEqual(value['file']['byteLength'], len(data))
            self.assertEqual(value['inputSha256'], 'sha256:' + hashlib.sha256(source).hexdigest())
            self.assertEqual(value['embeddedImages'], 1)
            self.assertEqual(value['images'], 1)
            self.assertEqual(value['width'], 800)
            self.assertEqual(value['pageWidth'], 760)
            self.assertEqual(result['sourceHashes']['doc_convert.py'], hashlib.sha256((MODULES / 'vendor/doc_convert.py').read_bytes()).hexdigest())
            if kind == 'png':
                from PIL import Image
                with Image.open(self.workspace / output) as rendered:
                    self.assertEqual(rendered.width, 1600)
                    self.assertGreater(rendered.height, 2000)
                self.assertEqual(value['deviceScaleFactor'], 2)
            if kind == 'html':
                document = data.decode('utf-8')
                for original in ['<table>', '<strong>加粗</strong>', '<blockquote>', '<ul>', 'print(', 'data:image/png;base64,']:
                    self.assertIn(original, document)
                self.assertIn('max-width:760px', document)
            self.assertFalse(list((self.workspace / 'outputs/topic').glob('.document-export-*')))
        self.assertEqual(self.source.read_bytes(), source)
        self.assertEqual((self.workspace / 'notes/picture.png').read_bytes(), image)

    def test_existing_destination_is_never_overwritten(self):
        target = self.workspace / 'keep.pdf'
        target.write_bytes(b'existing user data')
        self.assertIn('already exists', self.call(fail=True, outputPath='keep.pdf'))
        self.assertEqual(target.read_bytes(), b'existing user data')

    def test_workspace_boundary_and_bounded_inputs(self):
        for fields in [{'inputPath':'../outside.md'}, {'outputPath':'../outside.pdf'},
            {'inputPath':'.easel-studio/state.md'}, {'outputPath':'.easel-studio/out.pdf'},
            {'inputPath':'notes/picture.png'}, {'format':'docx'}, {'width':True}, {'width':319}, {'pageWidth':4097}]:
            self.call(fail=True, **{'outputPath':'out.pdf', **fields})
        self.source.write_bytes(b'x' * (2 * 1024 * 1024 + 1))
        self.assertIn('2 MiB', self.call(fail=True, outputPath='out.html'))

    def test_relative_absolute_and_file_uri_images_are_embedded_inside_workspace(self):
        image = self.workspace / 'notes/picture.png'
        self.source.write_text(f'# Pictures\n\n![one]({image})\n\n![two]({image.as_uri()})', encoding='utf-8')
        result = self.call(outputPath='pictures.html')['value']
        self.assertEqual(result['embeddedImages'], 2)
        self.assertEqual((self.workspace / 'pictures.html').read_text().count('data:image/png;base64,'), 2)
        for value in ['../../outside.png', 'file:///etc/passwd', 'file://server/share/pic.png', 'javascript:alert(1)', '../.easel-studio/no.png']:
            self.source.write_text('# Invalid\n\n<img src="' + value + '">', encoding='utf-8')
            self.call(fail=True, outputPath='invalid.html')
            self.assertFalse((self.workspace / 'invalid.html').exists())

    def test_broken_images_fail_without_final_file_or_scratch(self):
        self.source.write_text('# Broken\n\n<img src="data:image/png;base64,AAAA">', encoding='utf-8')
        for kind in ['pdf', 'png']:
            error = self.call(fail=True, outputPath='outputs/broken.' + kind)
            self.assertIn('images could not be loaded', error)
            self.assertFalse((self.workspace / ('outputs/broken.' + kind)).exists())
        self.assertFalse(list((self.workspace / 'outputs').glob('.document-export-*')))

    def test_raw_html_cannot_run_scripts_or_navigate_away(self):
        self.source.write_text('# Safe\n\n<script>document.body.innerHTML="UNSAFE"</script>\n'
            '<base href="https://example.com"><form action="https://example.com"><input></form>', encoding='utf-8')
        self.call(outputPath='safe.html', title='<title & "text">')
        document = (self.workspace / 'safe.html').read_text()
        self.assertIn('script-src &#x27;none&#x27;', document)
        self.assertIn('form-action &#x27;none&#x27;', document)
        self.assertIn('&lt;title &amp; &quot;text&quot;&gt;', document)
        from playwright.sync_api import sync_playwright
        with sync_playwright() as driver:
            browser = driver.chromium.launch(headless=True)
            page = browser.new_page()
            page.goto((self.workspace / 'safe.html').as_uri(), wait_until='networkidle')
            self.assertIn('Safe', page.inner_text('body'))
            self.assertNotIn('UNSAFE', page.inner_text('body'))
            self.assertNotEqual(page.evaluate('document.baseURI'), 'https://example.com/')
            browser.close()

    def test_missing_dependencies_are_explicit_and_do_not_break_other_modules(self):
        error = self.call(fail=True, python=sys.executable, no_site=True, outputPath='missing.html')
        self.assertIn('ORCA_MEDIA_PYTHON', error)
        self.assertFalse((self.workspace / 'missing.html').exists())
        result = subprocess.run([sys.executable, '-S', '-B', str(MODULES/'content_bridge.py'), '--workspace', str(self.workspace)],
            input=json.dumps({'operation':'text.count','text':'可复用'}), capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_missing_browser_is_an_actionable_error_without_install_or_partial_output(self):
        error = self.call(fail=True, outputPath='outputs/no-browser.pdf', extra_env={'PLAYWRIGHT_BROWSERS_PATH':str(self.workspace/'empty-browser-cache')})
        self.assertIn('PLAYWRIGHT_BROWSERS_PATH', error)
        self.assertNotIn('Traceback', error)
        self.assertFalse((self.workspace/'outputs/no-browser.pdf').exists())
        self.assertFalse(list((self.workspace/'outputs').glob('.document-export-*')))

    def test_original_document_skill_is_ready_without_fake_references(self):
        result = subprocess.run([sys.executable, '-S', '-B', str(MODULES/'content_bridge.py'), '--workspace', str(self.workspace)],
            input=json.dumps({'operation':'skills.prepare','name':'doc-convert','input':'导出 notes/draft.md 三种格式'}), capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        task = json.loads(result.stdout)['value']
        original = (MODULES/'vendor/skills/doc-convert/SKILL.md').read_text()
        self.assertIn(original, task['prompt'])
        self.assertIn('documents.convert', task['prompt'])
        self.assertIn('orca factory call', task['prompt'])
        self.assertEqual(task['references'], [])
        provenance = json.loads((MODULES.parent/'source-provenance.json').read_text())['document_converter']
        self.assertEqual(provenance['vendored_sha256'], hashlib.sha256((MODULES/'vendor/doc_convert.py').read_bytes()).hexdigest())


if __name__ == '__main__':
    unittest.main()
