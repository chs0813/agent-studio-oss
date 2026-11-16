"""Prepared photo cards and mixed original HTML bundles, not semantic approval."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths
import content_xhs_note
import xhs_note_inputs


def inputs(root, *, mixed=False):
    meta = runpy.run_path(str(ROOT / 'config/scripts/easel-xhs-note-smoke.py'))['inputs'](root)
    slots = ['cover.jpg', 'middle.png', 'ending.webp']
    for i, (name, fmt) in enumerate(zip(slots, ['JPEG', 'PNG', 'WEBP'])):
        Image.new('RGB', (300, 400), ['#edaa65', '#61af85', '#547ab0'][i]).save(root / name, format=fmt)
        meta['cards'][i]['synthesis_strategy'] = 'collage' if i == 1 else 'text_on_photo'
    Image.new('RGB', (500, 300), '#bea892').save(root / 'source.png')
    meta['materials'] = [{'id': 'm001', 'kind': 'image', 'path': 'source.png', 'caption': '测试素材', 'usage': 'content-1'}]
    meta['cards'][1]['material_refs'] = ['m001']
    if mixed:
        meta['cards'][1]['synthesis_strategy'] = 'html_card'
        slots[1] = None
        html = (root / 'cards.html').read_text()
        sections = html.split('<article class="card">')
        (root / 'cards.html').write_text(sections[0] + '<article class="card">' + sections[2])
    (root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
    return slots


class PhotoNoteTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.slots = inputs(self.root)
        self.paths = ContentPaths(self.root)

    def request(self, **extra):
        return {'operation': 'xhs.run', 'mode': 'bundle', 'metaPath': 'meta.json', 'draftPath': 'draft.md',
                'topic': '照片笔记', 'cardImagePaths': self.slots, **extra}

    def call(self, request):
        response = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(self.root)],
                                  input=json.dumps(request), text=True, capture_output=True, timeout=120)
        self.assertEqual(response.returncode, 0, response.stderr)
        return json.loads(response.stdout)['value']

    def test_photo_only_preserves_encoding_bytes_material_ids_and_cold_record(self):
        before = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.root.iterdir() if p.is_file()}
        with patch.object(content_xhs_note.content_cards, 'execute', side_effect=AssertionError('No HTML renderer for photos')):
            direct = content_xhs_note.execute(self.paths, self.request(topic='直接验证'))
        self.assertEqual(direct['audits'], [])
        value = self.call(self.request())
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(value['audits'], [])
        self.assertEqual(len(value['photoChecks']), 3)
        bundle = self.root / value['outputDirectory']
        meta = json.loads((bundle / 'meta.json').read_text())
        for source, name, check in zip(self.slots, meta['images'], value['photoChecks']):
            self.assertEqual((bundle / name).read_bytes(), (self.root / source).read_bytes())
            self.assertEqual(check['semanticReview'], 'unverified')
            self.assertEqual(check['sourceSha256'], before[source])
        self.assertEqual(meta['cover_image'], meta['images'][0])
        self.assertEqual(meta['cards'][1]['material_refs'], ['m001'])
        self.assertEqual((bundle / meta['materials'][0]['path']).read_bytes(), (self.root / 'source.png').read_bytes())
        self.assertEqual(meta['materials'][0]['caption'], '测试素材')
        self.assertEqual(json.loads((bundle / 'reference/checks.json').read_text())['photoChecks'], value['photoChecks'])
        for artifact in value['artifacts']:
            self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256((self.root / artifact['path']).read_bytes()).hexdigest())
        for name, sha in before.items():
            self.assertEqual(hashlib.sha256((self.root / name).read_bytes()).hexdigest(), sha)
        listing = self.call({'operation': 'production.list'})
        restored = self.call({'operation': 'production.get', 'id': listing['items'][0]['id']})
        self.assertEqual(restored['record']['value'], value)

    def test_mixed_note_audits_only_html_in_global_order(self):
        self.slots = inputs(self.root, mixed=True)
        value = self.call(self.request(inputPath='cards.html', style='swiss', scale=1))
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(len(value['audits']), 1)
        self.assertEqual(len(value['photoChecks']), 2)
        self.assertEqual([p['page'] for p in value['photoChecks']], [1, 3])
        self.assertTrue(value['audits'][0]['file'].endswith('card_2.png'))
        meta = json.loads((self.root / value['outputDirectory'] / 'meta.json').read_text())
        self.assertEqual(meta['images'], ['images/card_1.jpg', 'images/card_2.png', 'images/card_3.webp'])
        self.assertEqual((self.root / value['outputDirectory'] / meta['materials'][0]['path']).read_bytes(), (self.root / 'source.png').read_bytes())

    def test_bad_sources_or_strategy_never_publish(self):
        changes = [
            {'cardImagePaths': self.slots[:2]},
            {'cardImagePaths': [None, *self.slots[1:]]},
            {'cardImagePaths': ['../escape.jpg', *self.slots[1:]]}
        ]
        for change in changes:
            with self.subTest(change=change), self.assertRaises((ValueError, FileNotFoundError)):
                content_xhs_note.execute(self.paths, self.request(**change))
        Image.new('RGB', (300, 300)).save(self.root / 'cover.jpg')
        with self.assertRaisesRegex(ValueError, '3:4'):
            content_xhs_note.execute(self.paths, self.request())
        (self.root / 'cover.jpg').write_bytes(b'not a real image')
        with self.assertRaises(ValueError):
            content_xhs_note.execute(self.paths, self.request())
        self.assertFalse((self.root / 'outputs').exists())

    def test_missing_or_duplicate_material_id_is_rejected_without_output(self):
        for materials in [[], [{'id': 'm001', 'kind': 'image', 'path': 'source.png'}] * 2]:
            meta = json.loads((self.root / 'meta.json').read_text())
            meta['materials'] = materials
            (self.root / 'meta.json').write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError, 'material'):
                content_xhs_note.execute(self.paths, self.request())
        self.assertFalse((self.root / 'outputs').exists())

    def test_copy_race_cannot_publish_different_bytes(self):
        copy = content_xhs_note.shutil.copyfile
        def raced(source, target):
            copy(source, target)
            if Path(source).name == 'cover.jpg':
                Path(target).write_bytes(b'changed during copy')
        with patch.object(content_xhs_note.shutil, 'copyfile', side_effect=raced):
            with self.assertRaisesRegex(ValueError, 'changed'):
                content_xhs_note.execute(self.paths, self.request())
        self.assertFalse((self.root / 'outputs').exists())

    def test_metadata_change_during_original_check_cannot_be_reported_as_the_checked_input(self):
        original = xhs_note_inputs.subprocess.run
        def changed(*args, **kwargs):
            checked = original(*args, **kwargs)
            meta = json.loads((self.root / 'meta.json').read_text())
            meta['title'] = '校验期间被修改'
            (self.root / 'meta.json').write_text(json.dumps(meta))
            return checked
        with patch.object(xhs_note_inputs.subprocess, 'run', side_effect=changed):
            with self.assertRaisesRegex(ValueError, 'changed'):
                content_xhs_note.execute(self.paths, self.request())
        self.assertFalse((self.root / 'outputs').exists())

    def test_configured_pixel_budget_and_animated_cards_are_rejected(self):
        with patch.object(Image, 'MAX_IMAGE_PIXELS', 90_000):
            with self.assertRaisesRegex(ValueError, 'pixel budget'):
                content_xhs_note.execute(self.paths, self.request())
        Image.new('RGB', (300, 400), 'red').save(self.root / 'ending.webp', format='WEBP', save_all=True,
                                              append_images=[Image.new('RGB', (300, 400), 'blue')])
        with self.assertRaisesRegex(ValueError, 'static'):
            content_xhs_note.execute(self.paths, self.request())
        self.assertFalse((self.root / 'outputs').exists())


if __name__ == '__main__':
    unittest.main()
