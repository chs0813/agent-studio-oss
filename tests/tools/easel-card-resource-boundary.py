"""Actual Chromium card resources must stay within the bound workspace."""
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
BRIDGE = ROOT / 'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
DOCUMENT = runpy.run_path(str(Path(__file__).with_name('easel-card-fixtures.py')))['document']
MARKER = (255, 0, 255)


class ResourceTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.workspace = self.root / 'workspace'
        self.workspace.mkdir()
        self.outside = self.root / 'outside.png'
        Image.new('RGB', (128, 128), MARKER).save(self.outside)

    def render(self, markup):
        (self.workspace / 'quote.html').write_text(DOCUMENT().replace('</article>', markup + '</article>'), encoding='utf-8')
        return subprocess.run([PYTHON, str(BRIDGE), '--workspace', str(self.workspace)], input=json.dumps({'operation': 'cards.run', 'mode': 'render', 'variant': 'quote', 'style': 'swiss', 'scale': 1, 'inputPath': 'quote.html', 'outputDirectory': 'outputs'}), text=True, capture_output=True, timeout=90)

    def test_direct_outside_file_image_is_rejected_without_publication(self):
        result = self.render(f'<img src="{self.outside.as_uri()}" style="position:absolute;left:0;top:0;width:128px;height:128px">')
        self.assertEqual(result.returncode, 2, result.stdout)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_symlink_asset_outside_workspace_is_rejected(self):
        (self.workspace / 'marker.png').symlink_to(self.outside)
        result = self.render('<img src="marker.png" style="position:absolute;left:0;top:0;width:128px;height:128px">')
        self.assertEqual(result.returncode, 2, result.stdout)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_relative_workspace_asset_remains_visible(self):
        Image.new('RGB', (128, 128), MARKER).save(self.workspace / 'marker.png')
        result = self.render('<img src="marker.png" style="position:absolute;left:0;top:0;width:128px;height:128px">')
        self.assertEqual(result.returncode, 0, result.stderr)
        value = json.loads(result.stdout)['value']
        self.assertEqual(value['status'], 'passed')
        with Image.open(self.workspace / value['artifacts'][0]['path']) as image:
            self.assertEqual(image.convert('RGB').getpixel((32, 32)), MARKER)

    def test_dynamic_outside_file_never_reaches_rendered_pixels(self):
        script = '<script>const image=document.createElement("img");image.style="position:absolute;left:0;top:0;width:128px;height:128px";image.src=' + json.dumps(self.outside.as_uri()) + ';document.body.appendChild(image)</script>'
        result = self.render(script)
        self.assertEqual(result.returncode, 2, result.stdout)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_workspace_file_uri_keeps_original_image_pixels(self):
        marker = self.workspace / 'marker.png'
        Image.new('RGB', (128, 128), MARKER).save(marker)
        result = self.render(f'<img src="{marker.as_uri()}" style="position:absolute;left:0;top:0;width:128px;height:128px">')
        self.assertEqual(result.returncode, 0, result.stderr)
        value = json.loads(result.stdout)['value']
        with Image.open(self.workspace / value['artifacts'][0]['path']) as image:
            self.assertEqual(image.convert('RGB').getpixel((32, 32)), MARKER)


if __name__ == '__main__':
    unittest.main()
