"""Original video storyboard/cover bundles; no generated movie or semantic approval."""
import copy
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
import wave
from unittest.mock import patch

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
BRIDGE = MODULES / 'content_bridge.py'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths
import content_xhs_note
from video_runtime import tools


def inputs(root, *, html=False):
    meta = runpy.run_path(str(ROOT / 'config/scripts/easel-xhs-note-smoke.py'))['inputs'](root)
    meta.update(post_format='video', card_count=1, cards=meta['cards'][:1],
                shots=[{'index': i + 1, 'duration_sec': 3,
                        'narration': '先核对原始素材，再记录实际结果。',
                        'on_screen_text': '保留真实记录', 'visual': '按顺序展示工作记录'} for i in range(6)])
    if html:
        source = (root / 'cards.html').read_text()
        sections = source.split('<article class="card">')
        (root / 'cards.html').write_text(sections[0] + '<article class="card">' + sections[1])
    else:
        meta['cards'][0]['synthesis_strategy'] = 'text_on_photo'
        Image.new('RGB', (300, 400), '#edaa65').save(root / 'cover.png')
    (root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
    return meta


def media_inputs(root):
    meta = inputs(root)
    selected = tools()
    subprocess.run([selected['ffmpeg']['path'], '-nostdin', '-v', 'error', '-f', 'lavfi',
                    '-i', 'color=c=blue:s=120x160:r=12:d=1', '-c:v', 'libx264',
                    '-pix_fmt', 'yuv420p', str(root / 'source.mp4')], check=True, timeout=30)
    with wave.open(str(root / 'source.wav'), 'wb') as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(8000)
        audio.writeframes(b'\x00\x00' * 8000)
    (root / 'source.md').write_text('## 测试来源\n合成测试素材，不代表真实内容授权。')
    meta['materials'] = [{'id': identifier, 'kind': kind, 'path': path, 'caption': '测试来源',
                          'usage': 'reference-only'} for identifier, kind, path in
                         [('photo', 'image', 'cover.png'), ('video', 'video', 'source.mp4'),
                          ('audio', 'audio', 'source.wav'), ('text', 'text', 'source.md')]]
    meta['cards'][0]['material_refs'] = ['photo']
    for shot, identifier in zip(meta['shots'], ['photo', 'video', 'audio', 'text', 'video', 'photo']):
        shot['material_ref'] = identifier
    (root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
    return meta


def intake_inputs(root):
    meta = media_inputs(root)
    result = subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(root)],
                            input=json.dumps({'operation': 'xhs.run', 'mode': 'materials',
                                'materialPaths': ['cover.png', 'source.mp4', 'source.wav', 'source.md'],
                                'outputDirectory': 'outputs/intake'}), text=True, capture_output=True, timeout=120)
    if result.returncode:
        raise ValueError(result.stderr)
    materials = json.loads(result.stdout)['value']['materials']
    meta['materials'] = materials
    meta['cards'][0]['material_refs'] = ['m001']
    for shot, identifier in zip(meta['shots'], ['m001', 'm002', 'm003', 'm004', 'm002', 'm001']):
        shot['material_ref'] = identifier
    (root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
    return meta


class VideoNoteTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.paths = ContentPaths(self.root)
        self.meta = inputs(self.root)

    def save(self, meta):
        (self.root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))

    def request(self, **extra):
        return {'operation': 'xhs.run', 'mode': 'bundle', 'metaPath': 'meta.json',
                'draftPath': 'draft.md', 'topic': '视频分镜', 'cardImagePaths': ['cover.png'], **extra}

    def call(self, request):
        response = subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(self.root)],
                                  input=json.dumps(request), text=True, capture_output=True, timeout=120)
        self.assertEqual(response.returncode, 0, response.stderr)
        return json.loads(response.stdout)['value']

    def test_video_bundle_preserves_shots_cover_sources_and_cold_record(self):
        before = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.root.iterdir() if p.is_file()}
        value = self.call(self.request())
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(value['postFormat'], 'video')
        self.assertEqual(value['storyboardCheck'], {'shotCount': 6, 'durationSeconds': 18, 'semanticReview': 'unverified'})
        self.assertEqual(value['audits'], [])
        self.assertEqual(len(value['artifacts']), 4)
        exported = json.loads((self.root / value['outputDirectory'] / 'meta.json').read_text())
        self.assertEqual(exported['shots'], self.meta['shots'])
        self.assertEqual(exported['cover_image'], 'images/card_1.png')
        self.assertEqual((self.root / value['outputDirectory'] / exported['cover_image']).read_bytes(),
                         (self.root / 'cover.png').read_bytes())
        record_id = Path(value['recordPath']).stem
        self.assertEqual(self.call({'operation': 'production.get', 'id': record_id})['record']['value'], value)
        for name, sha in before.items():
            self.assertEqual(hashlib.sha256((self.root / name).read_bytes()).hexdigest(), sha)
        self.assertFalse(any(a['mediaType'].startswith('video/') for a in value['artifacts']))

    def test_html_cover_uses_existing_hard_audit_and_retains_storyboard(self):
        meta = inputs(self.root, html=True)
        value = self.call({'operation': 'xhs.run', 'mode': 'bundle', 'metaPath': 'meta.json',
                           'draftPath': 'draft.md', 'topic': 'HTML视频封面',
                           'inputPath': 'cards.html', 'style': 'swiss', 'scale': 1})
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(len(value['audits']), 1)
        self.assertTrue(value['audits'][0]['file'].endswith('images/card_1.png'))
        self.assertEqual(json.loads((self.root / value['outputDirectory'] / 'meta.json').read_text())['shots'], meta['shots'])

    def test_check_allows_unprepared_cover_without_rendering_or_record(self):
        del self.meta['cards']
        self.save(self.meta)
        value = self.call({'operation': 'xhs.run', 'mode': 'check', 'metaPath': 'meta.json', 'draftPath': 'draft.md'})
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(value['artifacts'], [])
        self.assertNotIn('recordPath', value)
        self.assertFalse((self.root / 'outputs').exists())
        with self.assertRaisesRegex(ValueError, 'one actual cover'):
            content_xhs_note.execute(self.paths, self.request())

    def test_invalid_shot_counts_indices_durations_and_text_reject_before_publication(self):
        variations = [('shots', []), ('shots', self.meta['shots'][:5]), ('shots', [None] * 6)]
        for field, invalid in [('index', True), ('index', 2), ('duration_sec', 1),
                               ('duration_sec', 9), ('duration_sec', float('nan')),
                               ('duration_sec', float('inf')), ('duration_sec', True),
                               ('narration', '字' * 31), ('on_screen_text', '字' * 16),
                               ('visual', ' '), ('material_ref', '')]:
            shots = copy.deepcopy(self.meta['shots'])
            shots[0][field] = invalid
            variations.append(('shots', shots))
        variations.append(('shots', [{**shot, 'duration_sec': 2} for shot in self.meta['shots']]))
        variations.append(('shots', [{**self.meta['shots'][0], 'index': i + 1, 'duration_sec': 8} for i in range(12)]))
        for field, invalid in variations:
            with self.subTest(invalid=str(invalid)[:60]):
                self.save({**self.meta, field: invalid})
                value = content_xhs_note.execute(self.paths, self.request())
                self.assertEqual(value['status'], 'rejected')
                self.assertEqual(value['artifacts'], [])
                self.assertNotIn('storyboardCheck', value)
                self.assertFalse((self.root / 'outputs').exists())

    def test_selected_video_audio_image_text_materials_are_portable_and_byte_exact(self):
        meta = media_inputs(self.root)
        before = {m['path']: (self.root / m['path']).read_bytes() for m in meta['materials']}
        value = self.call(self.request())
        folder = self.root / value['outputDirectory']
        exported = json.loads((folder / 'meta.json').read_text())
        self.assertEqual(exported['shots'], meta['shots'])
        self.assertEqual(len(exported['materials']), 4)
        self.assertEqual(len(value['artifacts']), 8)
        for material in exported['materials']:
            original = next(m for m in meta['materials'] if m['id'] == material['id'])
            self.assertTrue(material['path'].startswith('reference/material-'))
            self.assertEqual((folder / material['path']).read_bytes(), before[original['path']])
            self.assertEqual((self.root / original['path']).read_bytes(), before[original['path']])
        self.assertEqual({a['mediaType'] for a in value['artifacts']},
                         {'image/png', 'video/mp4', 'audio/wav', 'text/markdown', 'application/json'})
        self.assertTrue(all(path in value['inputHashes'] for path in before))
        restored = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
        self.assertEqual(restored['record']['value'], value)

    def test_invalid_material_identity_kind_and_path_do_not_publish(self):
        self.meta['shots'][0]['material_ref'] = 'missing'
        for materials in [[], [{'id': 'missing', 'kind': 'image', 'path': '../outside.png'}],
                          [{'id': 'missing', 'kind': 'video', 'path': 'cover.png'}],
                          [{'id': 'missing', 'kind': 'image', 'path': 'cover.png'}] * 2]:
            self.save({**self.meta, 'materials': materials})
            with self.assertRaises((ValueError, OSError)):
                content_xhs_note.execute(self.paths, self.request())
            self.assertFalse((self.root / 'outputs').exists())

    def test_corrupt_and_mislabelled_media_are_rejected(self):
        meta = media_inputs(self.root)
        for path, content in [('source.mp4', b'not a movie'), ('wrong.mkv', (self.root / 'source.mp4').read_bytes()),
                              ('wrong.mp4', (self.root / 'source.wav').read_bytes())]:
            with self.subTest(path=path):
                (self.root / path).write_bytes(content)
                current = copy.deepcopy(meta)
                current['materials'][1]['path'] = path
                self.save(current)
                with self.assertRaises(ValueError):
                    content_xhs_note.execute(self.paths, self.request())
                self.assertFalse((self.root / 'outputs').exists())

    def test_source_mutation_and_existing_destination_preserve_publication_boundary(self):
        original_copy = content_xhs_note.shutil.copyfile
        def changed(source, destination):
            copied = original_copy(source, destination)
            if Path(source).name == 'cover.png':
                Path(destination).write_bytes(b'changed')
            return copied
        with patch.object(content_xhs_note.shutil, 'copyfile', side_effect=changed):
            with self.assertRaisesRegex(ValueError, 'changed while copying'):
                content_xhs_note.execute(self.paths, self.request())
        self.assertFalse((self.root / 'outputs').exists())
        value = self.call(self.request())
        frozen = {a['path']: (self.root / a['path']).read_bytes() for a in value['artifacts']}
        with self.assertRaisesRegex(ValueError, 'already exists'):
            content_xhs_note.execute(self.paths, self.request())
        for path, contents in frozen.items():
            self.assertEqual((self.root / path).read_bytes(), contents)

    def test_image_note_still_rejects_one_card(self):
        self.save({**self.meta, 'post_format': 'image'})
        value = content_xhs_note.execute(self.paths, self.request())
        self.assertEqual(value['status'], 'rejected')
        self.assertEqual(value['artifacts'], [])

    def test_original_task_preparation_exposes_video_branch_without_claiming_a_movie(self):
        value = self.call({'operation': 'skills.prepare', 'name': 'xhs-note-creator',
                           'input': '视频笔记，6镜18秒，先给用户确认长文，使用真实封面。'})
        self.assertIn('post_format=video', value['prompt'])
        self.assertIn('material_ref', value['prompt'])
        self.assertIn('分镜计划不代表已生成成片', value['prompt'])
        self.assertIn('仅完成发布前准备，不对外发布', value['prompt'])

    def test_intake_video_frames_remain_portable_without_dangling_workspace_dependencies(self):
        meta = intake_inputs(self.root)
        value = self.call(self.request())
        folder = self.root / value['outputDirectory']
        exported = json.loads((folder / 'meta.json').read_text())
        video = next(m for m in exported['materials'] if m['kind'] == 'video')
        original = next(m for m in meta['materials'] if m['kind'] == 'video')
        self.assertEqual(len(value['artifacts']), 14)
        self.assertEqual(len(video['frames']), 6)
        for source, copied in zip(original['frames'], video['frames']):
            self.assertTrue(copied.startswith('reference/'))
            self.assertEqual((folder / copied).read_bytes(), (self.root / source).read_bytes())
            self.assertIn(source, value['inputHashes'])
        self.assertEqual(exported['shots'], meta['shots'])
        restored = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
        self.assertEqual(restored['record']['value'], value)

    def test_custom_density_survives_note_bundle_and_aggregate_frame_capacity_is_checked(self):
        meta = media_inputs(self.root)
        subprocess.run([tools()['ffmpeg']['path'], '-nostdin', '-y', '-v', 'error', '-f', 'lavfi',
                        '-i', 'color=c=blue:s=120x160:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                        str(self.root / 'source.mp4')], check=True, timeout=30)
        intake = self.call({'operation': 'xhs.run', 'mode': 'materials', 'materialPaths': ['source.mp4'],
                            'framesPerVideo': 12, 'outputDirectory': 'outputs/intake'})
        original_frames = intake['materials'][0]['frames']
        meta['materials'][1]['frames'] = original_frames
        self.save(meta)
        value = self.call(self.request())
        folder = self.root / value['outputDirectory']
        exported = json.loads((folder / 'meta.json').read_text())
        video = next(m for m in exported['materials'] if m['kind'] == 'video')
        self.assertEqual(len(video['frames']), 12)
        self.assertEqual(len(value['artifacts']), 20)
        for source, copied in zip(original_frames, video['frames']):
            self.assertEqual((self.root / source).read_bytes(), (folder / copied).read_bytes())
        overloaded = copy.deepcopy(meta)
        overloaded['materials'][1]['frames'] = [original_frames[0]] * 301
        self.save(overloaded)
        with self.assertRaisesRegex(ValueError, '300 total'):
            content_xhs_note.execute(self.paths, self.request(topic='超量帧'))

    def test_bad_intake_frame_dependencies_are_rejected_before_publication(self):
        meta = media_inputs(self.root)
        for frames in ['not-an-array', [None], ['../outside.png'], ['source.wav'], ['cover.png'] * 301]:
            with self.subTest(frames=frames):
                current = copy.deepcopy(meta)
                current['materials'][1]['frames'] = frames
                self.save(current)
                with self.assertRaises((ValueError, OSError)):
                    content_xhs_note.execute(self.paths, self.request())
                self.assertFalse((self.root / 'outputs').exists())


if __name__ == '__main__':
    unittest.main()
