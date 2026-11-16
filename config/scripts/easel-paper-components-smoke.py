"""Real local PDF parsing, extracted source figures and original audited slide components."""
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
import paper_slide_font


class PaperComponentsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-paper-components-')
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_shared_font_preserves_original_preferred_and_generic_families(self):
        font = self.root / 'font.otf'
        font.write_bytes(b'OTTO component-font-fixture')
        css = 'p{font-family:"Original Serif",Georgia,serif;}code{font-family:monospace;}'
        with patch.object(paper_slide_font, 'resolve_font', return_value=str(font)) as resolver:
            result = paper_slide_font.font_css(css)
        resolver.assert_called_once_with([])
        self.assertIn(base64.b64encode(font.read_bytes()).decode(), result)
        self.assertIn('"Original Serif",Georgia,"Easel CJK fallback",serif;', result)
        self.assertIn('font-family:"Easel CJK fallback",monospace;', result)
        self.assertNotIn(str(font), result)

    def test_actual_local_pdf_parse_and_two_original_images(self):
        from PIL import Image
        source = self.root / 'source.pdf'
        for number, color in [(1, '#3563a8'), (2, '#b06535')]:
            Image.new('RGB', (320, 180), color).save(self.root / f'figure-{number}.png')
        pdf_python = os.environ.get('EASEL_TEST_PDF_PYTHON', sys.executable)
        # PyMuPDF ships with the factory environment, so the fixture needs no extra package.
        program = ('import pymupdf; from pathlib import Path; import sys; '
            'root=Path(sys.argv[1]); doc=pymupdf.open(); page=doc.new_page(); '
            'page.insert_text((50,62),"Synthetic component input; no real research claim."); '
            'page.insert_text((50,92),"Method: compare two fictional groups, six samples each."); '
            'page.insert_image(pymupdf.Rect(50,182,370,362),filename=str(root/"figure-1.png")); '
            'page=doc.new_page(); '
            'page.insert_text((50,62),"Result: fictional scores are 10 and 14; no causal conclusion."); '
            'page.insert_image(pymupdf.Rect(50,182,370,362),filename=str(root/"figure-2.png")); '
            'doc.save(str(root/"source.pdf"))')
        subprocess.run([pdf_python, '-c', program, str(self.root)], check=True)
        before = source.read_bytes()
        original = self.load_ingest()
        target = self.root / 'assets/paper.pdf'
        original.fetch(str(source), str(target))
        with patch.dict(os.environ, {'MINERU_API_TOKEN': ''}), patch.object(
                original, '_opener', side_effect=AssertionError('Local path must not use network')):
            result = original.parse(str(target), str(self.root/'assets/parsed'))
        self.assertEqual(result['engine'], 'pdfplumber')
        self.assertEqual(len(result['figures']), 2)
        text = Path(result['text_file']).read_text()
        self.assertIn('six samples each', text)
        self.assertIn('10 and 14', text)
        self.assertEqual(source.read_bytes(), before)
        self.assertEqual(target.read_bytes(), before)
        self.assertTrue((self.root/'assets/parsed/parse-meta.json').is_file())
        self.assertIn('method', original.skeleton())
        if os.environ.get('EASEL_PAPER_COMPONENT_OUTPUT'):
            evidence = Path(os.environ['EASEL_PAPER_COMPONENT_OUTPUT'])/'pdf-input'
            evidence.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, evidence/'source.pdf')
            shutil.copytree(self.root/'assets/parsed', evidence/'parsed')
        with self.assertRaises(SystemExit), patch.dict(os.environ, {'MINERU_API_TOKEN': ''}):
            original.parse(str(self.root/'missing.pdf'), str(self.root/'missing-output'))
        self.assertFalse((self.root/'missing-output').exists())

    def test_ingest_host_defaults_local_and_never_loads_parent_dotenv(self):
        from paper_ingest_host import configured_ingest
        sentinel = 'EASEL_PAPER_TEST_DOTENV_SENTINEL'
        (self.root/'.env').write_text(sentinel+'=must-not-load\n')
        with patch.dict(os.environ, {'MINERU_API_TOKEN': 'synthetic-configured-token'}):
            os.environ.pop(sentinel, None)
            original = configured_ingest(False)
            self.assertEqual(os.environ['MINERU_API_TOKEN'], '')
            with patch('os.getcwd', return_value=str(self.root)):
                original._load_env()
            self.assertNotIn(sentinel, os.environ)
            self.assertEqual(os.environ['MINERU_API_TOKEN'], '')
        with patch.dict(os.environ, {'MINERU_API_TOKEN': ''}):
            with self.assertRaisesRegex(ValueError, 'configured MinerU'):
                configured_ingest(True)
        with patch.dict(os.environ, {'MINERU_API_TOKEN': 'synthetic-configured-token'}):
            original = configured_ingest(True)
            original._load_env()
            self.assertEqual(os.environ['MINERU_API_TOKEN'], 'synthetic-configured-token')

    def test_original_slide_validate_render_audit_and_explain_bad_input(self):
        directory = Path(os.environ.get('EASEL_PAPER_COMPONENT_OUTPUT', self.root/'rendered'))
        directory.mkdir(parents=True, exist_ok=True)
        original = paper_slide_font.original_renderer()
        plan = original._sample_plan()
        plan['source'] = 'Original renderer synthetic component sample, not a scientific paper'
        plan_file = directory / 'slide-plan.json'
        plan_file.write_text(json.dumps(plan, ensure_ascii=False, indent=2))
        self.assertEqual(original.validate_plan(plan_file, plan, check_assets=True), [])
        bad = json.loads(json.dumps(plan))
        bad['slides'][1]['steps'] = [{'title': '口号'}]
        self.assertTrue(original.validate_plan(plan_file, bad, check_assets=True))
        script = MODULES/'paper_slide_font.py'
        for arguments in [ ['validate', '--plan', str(plan_file)],
            ['render', '--plan', str(plan_file), '--out-dir', str(directory/'slides')],
            ['audit', '--plan', str(plan_file), '--slides-dir', str(directory/'slides'),
             '--contact-sheet', str(directory/'contact-sheet.jpg')] ]:
            result = subprocess.run([sys.executable, '-B', str(script), *arguments],
                capture_output=True, text=True, timeout=180)
            self.assertEqual(result.returncode, 0, result.stdout+result.stderr)
        report = json.loads((directory/'slides/slide-audit.json').read_text())
        self.assertTrue(report['pass'])
        self.assertEqual(len(list((directory/'slides').glob('slide_*.png'))), 3)
        html = (directory/'slides/slides.html').read_text()
        self.assertIn('Easel CJK fallback', html)
        self.assertTrue((directory/'contact-sheet.jpg').is_file())
        from playwright.sync_api import sync_playwright
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                page = browser.new_page()
                page.goto((directory/'slides/slides.html').as_uri())
                page.evaluate('document.fonts.ready')
                fonts = page.evaluate('Array.from(document.fonts).map(f=>({family:f.family,status:f.status}))')
                self.assertIn({'family': 'Easel CJK fallback', 'status': 'loaded'}, fonts)
                (directory/'loaded-fonts.json').write_text(json.dumps(fonts))
            finally:
                browser.close()
        print('actual component slides:', directory)

    def load_ingest(self):
        import importlib.util
        script = MODULES/'vendor/skills/paper-explainer/scripts/paper_ingest.py'
        spec = importlib.util.spec_from_file_location('original_paper_ingest_test', script)
        original = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(original)
        return original


if __name__ == '__main__':
    unittest.main()
