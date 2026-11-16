"""Original remaining quality gates, with real clip windows, sheets and cold records."""
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from video_runtime import tools


def fixture(root):
    Image.new('RGB', (64, 36), 'red').save(root / 'before.png')
    Image.new('RGB', (64, 36), 'blue').save(root / 'after.png')
    subprocess.run([tools()['ffmpeg']['path'], '-v', 'error', '-f', 'lavfi', '-i',
                    'color=c=red:s=96x96:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                    str(root / 'clip.mp4')], check=True, capture_output=True, timeout=30)
    scenes = {'scenes': [{'id': 1, 'start': 0, 'end': 1, 'cards': [{'slot': 'center', 'form': 'rings', 'variant': 'v1'}], 'transition': 'wipe'},
                         {'id': 2, 'start': 1, 'end': 2, 'cards': [{'slot': 'center', 'form': 'rings', 'variant': 'v2'}], 'transition': 'slide'}]}
    layout = {'frame': [1000, 1000], 'elements': [{'name': 'hero', 'rect': [104, 104, 200, 200]}, {'name': 'detail', 'rect': [400, 104, 200, 200]}]}
    for name, value in [('scenes', scenes), ('layout', layout), ('reference', {'items': [{'form': 'rings', 'style': '参考风格'}]}),
                        ('match', [{'scene': 1, 'no': '①', 'sub': '真实素材窗口', 'clip': 'clip.mp4', 'clip_start': 0.1, 'dur': 1, 'credit': 'synthetic control'}])]:
        (root / (name + '.json')).write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
    return {'operation': 'videogates.run', 'timelinePath': 'scenes.json', 'layoutPath': 'layout.json',
            'duplicationPath': 'scenes.json', 'referencePath': 'reference.json', 'matchPath': 'match.json',
            'matchSheet': True, 'transitionPairs': [['before.png', 'after.png']], 'outputPath': 'outputs/all.json'}


class DeclarationGatesTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.request = fixture(self.root)

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, fields):
        return execute(self.root, {'operation': 'videogates.run', 'outputPath': 'outputs/check.json', **fields})['value']

    def test_original_gates_real_match_tables_sheet_and_cold_record(self):
        value = execute(self.root, self.request)['value']
        self.assertTrue(value['gatesPassed'])
        self.assertEqual({c['gate'] for c in value['checks']}, {'timeline', 'layout', 'duplication', 'match', 'transition'})
        self.assertEqual(len(value['artifacts']), 6)
        self.assertTrue(any(a['path'].endswith('.match.md') for a in value['artifacts']))
        sheet = next(a for a in value['artifacts'] if a['path'].endswith('_sheet.png'))
        with Image.open(self.root / sheet['path']) as image:
            self.assertEqual(image.size, (960, 310))
        self.assertTrue(value['runtimeTools']['font']['sha256'])
        fresh = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(self.root),
            '--request', json.dumps({'operation': 'production.get', 'id': Path(value['recordPath']).stem})],
            check=True, text=True, capture_output=True, timeout=30)
        self.assertEqual(json.loads(fresh.stdout)['value']['record']['value'], value)
        self.assertFalse(value['fullOriginalWorkflowVerified'])

    def test_overlapping_gapped_short_scenes_are_rejected_by_original_defaults(self):
        for name, scenes, reason in [('overlap', [{'start': 0, 'end': 2}, {'start': 1, 'end': 3}], '重叠'),
                                     ('gap', [{'start': 0, 'end': 1}, {'start': 2, 'end': 3}], '长间隙'),
                                     ('short', [{'start': 0, 'end': 0.5}], '过短')]:
            (self.root / (name + '.json')).write_text(json.dumps({'scenes': scenes}))
            value = self.call({'timelinePath': name + '.json', 'outputPath': 'outputs/' + name + '.json'})
            self.assertFalse(value['gatesPassed'])
            self.assertIn(reason, value['checks'][0]['report'])

    def test_original_layout_and_duplication_fail_then_declared_revision_passes(self):
        layout = {'frame': [1000, 1000], 'elements': [{'name': 'a', 'rect': [0, 0, 300, 300]}, {'name': 'b', 'rect': [0, 0, 300, 300]}]}
        (self.root / 'bad-layout.json').write_text(json.dumps(layout))
        value = self.call({'layoutPath': 'bad-layout.json'})
        self.assertFalse(value['gatesPassed'])
        self.assertIn('重叠', value['checks'][0]['report'])
        layout['elements'][0]['edge'] = layout['elements'][1]['edge'] = True
        layout['allow_overlap'] = [['a', 'b']]
        (self.root / 'fixed-layout.json').write_text(json.dumps(layout))
        self.assertTrue(self.call({'layoutPath': 'fixed-layout.json', 'outputPath': 'outputs/fixed.json'})['gatesPassed'])
        data = json.loads((self.root / 'scenes.json').read_text())
        data['scenes'][1]['cards'] = data['scenes'][0]['cards']
        data['scenes'][1]['transition'] = 'wipe'
        (self.root / 'dup.json').write_text(json.dumps(data))
        value = self.call({'duplicationPath': 'dup.json', 'outputPath': 'outputs/dup.json'})
        self.assertFalse(value['gatesPassed'])
        self.assertIn('片内重复', value['checks'][0]['report'])
        self.assertIn('相邻场转场重复', value['checks'][0]['report'])

    def test_transition_pixel_difference_uses_original_six_percent_threshold(self):
        value = self.call({'transitionPairs': [['before.png', 'before.png']]})
        self.assertFalse(value['gatesPassed'])
        self.assertIn('阈值 6%', value['checks'][0]['report'])
        original = runpy.run_path(str(MODULES / 'vendor/skills/video-production/vendor/video-pipeline-sdk/gates/check_transitions.py'))
        self.assertEqual(original['diff_ratio'](self.root / 'before.png', self.root / 'after.png')[0], 1)
        self.assertTrue(self.call({'transitionPairs': [['before.png', 'after.png']], 'outputPath': 'outputs/transition.json'})['gatesPassed'])

    def test_actual_clip_duration_missing_clip_and_blank_subtitle_fail_match(self):
        for i, extra in enumerate([{'dur': 4}, {'clip': 'missing.mp4'}, {'sub': ''}]):
            scenes = json.loads((self.root / 'match.json').read_text())
            scenes[0].update(extra)
            (self.root / f'match-{i}.json').write_text(json.dumps(scenes))
            self.assertFalse(self.call({'matchPath': f'match-{i}.json', 'outputPath': f'outputs/match-{i}.json'})['gatesPassed'])

    def test_empty_scenes_nonfinite_values_bad_sheet_ids_and_path_escape_do_not_publish(self):
        for i, fields in enumerate([{'timelinePath': 'empty.json'}, {'referencePath': 'reference.json'},
                                   {'matchSheet': True}, {'transitionPairs': [['../outside.png', 'after.png']]},
                                   {'matchPath': 'match.json', 'clipsPath': '../outside'}]):
            (self.root / 'empty.json').write_text('{"scenes":[]}')
            with self.assertRaises((ValueError, FileNotFoundError)):
                self.call({**fields, 'outputPath': f'outputs/rejected-{i}.json'})
        data = json.loads((self.root / 'match.json').read_text())
        data[0]['scene'] = '../../escape'
        (self.root / 'match.json').write_text(json.dumps(data))
        with self.assertRaises(ValueError):
            self.call({'matchPath': 'match.json', 'matchSheet': True})
        (self.root / 'bad-time.json').write_text('{"scenes":[{"start":NaN,"end":2}]}')
        with self.assertRaises(ValueError):
            self.call({'timelinePath': 'bad-time.json'})
        self.assertFalse((self.root / 'outputs/production-records').exists())

    def test_large_overlap_report_cannot_publish_a_record_that_the_owner_cannot_read(self):
        layout = {'frame': [1000, 1000], 'elements': [
            {'name': '重叠元素' * 35 + str(i), 'rect': [104, 104, 200, 200]} for i in range(100)]}
        (self.root / 'large-layout.json').write_text(json.dumps(layout, ensure_ascii=False), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'record capacity'):
            self.call({'layoutPath': 'large-layout.json'})
        self.assertFalse((self.root / 'outputs/check.json').exists())
        self.assertFalse((self.root / 'outputs/production-records').exists())

    def test_json_only_gates_do_not_require_unselected_media_packages(self):
        request = {'operation': 'videogates.run', 'timelinePath': 'scenes.json', 'layoutPath': 'layout.json',
                   'duplicationPath': 'scenes.json', 'outputPath': 'outputs/stdlib.json'}
        reply = subprocess.run([sys.executable, '-S', '-B', str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.root), '--request', json.dumps(request)], capture_output=True, text=True, timeout=30)
        self.assertEqual(reply.returncode, 0, reply.stderr)
        self.assertTrue(json.loads(reply.stdout)['value']['gatesPassed'])


if __name__ == '__main__':
    unittest.main()
