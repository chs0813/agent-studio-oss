"""Original helper execution, contained writes, local timing and FFT admission boundaries."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from content_paths import ContentPaths
import clipify_alignment
import content_clipify
import media_backends
from clipify_inputs import motion, timeline, words


class ClipifyAtoms(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-clipify-atomic-')
        self.root = Path(self.temporary.name).resolve()
        self.paths = ContentPaths(self.root)
        (self.root / 'inputs').mkdir()

    def tearDown(self):
        self.temporary.cleanup()

    def put(self, name, data):
        path = self.root / 'inputs' / name
        path.write_text(data, encoding='utf-8')
        return path

    def test_original_timeline_and_pan_are_persisted_and_read_after_process_exit(self):
        payload = ''.join(f'frame:{i} pts:{i} pts_time:{i/30:.6f}\n'
                          'lavfi.signalstats.YAVG=0\n' for i in range(60))
        for side in ['left', 'right']:
            self.put(side + '.txt', payload)
        result = execute(self.root, {'operation': 'clipify.run', 'mode': 'analyze',
            'leftMotionPath': 'inputs/left.txt', 'rightMotionPath': 'inputs/right.txt'})['value']
        self.assertTrue(result['motionTieFallback'])
        self.assertEqual(result['motionSamples'], 60)
        segments = json.loads((self.root / result['artifacts'][0]['path']).read_text())
        self.assertEqual(segments, [{'start': 0.0, 'end': 2.0, 'speaker': 'left'}])
        pan = execute(self.root, {'operation': 'clipify.run', 'mode': 'pan',
            'segmentsPath': result['artifacts'][0]['path'], 'leftX': 2, 'rightX': 10})['value']
        self.assertEqual((self.root / pan['artifacts'][0]['path']).read_text(), '2\n')
        record = Path(pan['recordPath']).stem
        process = subprocess.run([sys.executable, str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.root)], input=json.dumps({'operation': 'production.get', 'id': record}),
            text=True, capture_output=True, timeout=15)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertEqual(json.loads(process.stdout)['value']['record']['value'], pan)

    def test_actual_word_data_remains_unequal_and_preserves_original_three_styles(self):
        data = {'wordSegments': [{'words': [{'start': .1, 'end': .25, 'word': ' Ask'},
                                          {'start': .5, 'end': .9, 'word': ' not'}]}]}
        source = self.put('words.json', json.dumps(data))
        before = source.read_bytes()
        for style in ['opus', 'karaoke', 'minimal']:
            value = execute(self.root, {'operation': 'clipify.run', 'mode': 'captions',
                'transcriptPath': 'inputs/words.json', 'style': style,
                'outputPath': 'outputs/clipify/' + style + '.ass'})['value']
            self.assertEqual(value['wordCount'], 2)
            text = (self.root / value['artifacts'][0]['path']).read_text()
            self.assertIn('0:00:00.10,0:00:00.50', text)
            self.assertIn('0:00:00.50,0:00:00.90', text)
            self.assertEqual('{\\c' in text, style != 'minimal')
        self.assertEqual(source.read_bytes(), before)
        source.write_text(json.dumps({'segments': [{'start': 0, 'end': 1, 'text': 'No words'}]}))
        with self.assertRaisesRegex(ValueError, 'actual Clipify word'):
            words(source)

    def test_motion_rate_missing_energy_and_discontinuous_timeline_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'input budget'):
            motion(self.put('oversized-motion.txt', 'x' * (4 * 1024 * 1024 + 1)))
        malicious = self.put('override.json', json.dumps({'wordSegments': [{'words': [
            {'word': '{\\pos(0,0)}hidden', 'start': 0, 'end': 1}]}]}))
        with self.assertRaisesRegex(ValueError, 'ASS controls'):
            words(malicious)
        for payload in ['frame:0 pts:0 pts_time:0\n',
                        'frame:0 pts:0 pts_time:0\nlavfi.signalstats.YAVG=NaN\n',
                        'frame:0 pts:0 pts_time:0\nlavfi.signalstats.YAVG=2\n'
                        'frame:1 pts:1 pts_time:0.04\nlavfi.signalstats.YAVG=3\n']:
            with self.assertRaises(ValueError):
                motion(self.put('bad-motion.txt', payload))
        bad = self.put('gap.json', json.dumps([{'start': 1, 'end': 2, 'speaker': 'left'}]))
        with self.assertRaises(ValueError):
            timeline(bad)

    def test_fft_is_deferred_without_capacity_and_rejects_invalid_pcm_before_loading(self):
        clip = self.root / 'inputs/clip.pcm'
        source = self.root / 'inputs/window.pcm'
        clip.write_bytes(b'\0\1' * 100)
        source.write_bytes(b'\0\1' * 1000)
        with patch.object(clipify_alignment, 'capacity', return_value=(1024, 'normal')):
            with self.assertRaisesRegex(ValueError, 'working memory'):
                clipify_alignment.preflight([clip, source])
        with patch.object(clipify_alignment, 'capacity', side_effect=OSError('unavailable')):
            with self.assertRaisesRegex(ValueError, 'could not be assessed'):
                clipify_alignment.preflight([clip, source])
        clip.write_bytes(b'odd')
        with self.assertRaises(ValueError):
            clipify_alignment.preflight([clip, source])

    def test_unknown_identity_paths_and_collisions_are_not_published(self):
        source = self.put('pan.json', '[{"start":0,"end":1,"speaker":"left"}]')
        request = {'operation': 'clipify.run', 'mode': 'pan', 'segmentsPath': 'inputs/pan.json',
                   'leftX': 0, 'rightX': 2, 'outputPath': 'outputs/pan.txt'}
        for fields in [{'agentId': 'other'}, {'workspacePath': '/other'}, {'download': True},
                       {'segmentsPath': '../outside'}, {'outputPath': 'inputs/overwritten.txt'},
                       {'leftX': True}, {'rightX': -1}]:
            with self.assertRaises((ValueError, FileNotFoundError)):
                execute(self.root, {**request, **fields})
        value = execute(self.root, request)['value']
        before = (self.root / value['artifacts'][0]['path']).read_bytes()
        with self.assertRaises(ValueError):
            execute(self.root, request)
        self.assertEqual((self.root / value['artifacts'][0]['path']).read_bytes(), before)
        self.assertTrue(source.is_file())

    def test_registered_replacement_failure_and_unbind_keep_the_workspace_owner(self):
        self.put('pan.json', '[{"start":0,"end":1,"speaker":"left"}]')
        request = {'operation': 'clipify.run', 'mode': 'pan', 'segmentsPath': 'inputs/pan.json',
                   'leftX': 0, 'rightX': 2, 'outputPath': 'outputs/replacement.txt'}
        descriptor = {**media_backends.BACKENDS['easel-clipify'], 'label': 'Installed test replacement'}
        with patch.dict(media_backends.BACKENDS, {'installed-clipify': descriptor}):
            execute(self.root, {'operation': 'media.bind', 'capability': 'clipify.run',
                               'backend': 'installed-clipify'})
            with patch.object(content_clipify, 'execute', wraps=content_clipify.execute) as helper:
                value = execute(self.root, request)['value']
                helper.assert_called_once()
            self.assertEqual(value['backend']['id'], 'installed-clipify')
            before = list((self.root / 'outputs/production-records').iterdir())
            with patch.object(content_clipify, 'execute', side_effect=ValueError('Backend unavailable')):
                with self.assertRaisesRegex(ValueError, 'Backend unavailable'):
                    execute(self.root, {**request, 'outputPath': 'outputs/failed.txt'})
            self.assertFalse((self.root / 'outputs/failed.txt').exists())
            self.assertEqual(list((self.root / 'outputs/production-records').iterdir()), before)
            execute(self.root, {'operation': 'media.unbind', 'capability': 'clipify.run'})
            restored = execute(self.root, {**request, 'outputPath': 'outputs/restored.txt'})['value']
            self.assertEqual(restored['backend']['id'], 'easel-clipify')


if __name__ == '__main__':
    unittest.main()
