"""Original quality gates: real audio rejection/rework, pixel parity and cold records."""
import json
import hashlib
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from video_runtime import tools


def fixture(root):
    Image.new('RGB', (40, 20), (34, 211, 238)).save(root / 'frame.png')
    ffmpeg = tools()['ffmpeg']['path']
    for name, volume in [('quiet', '0.5'), ('loud', '6')]:
        subprocess.run([ffmpeg, '-v', 'error', '-f', 'lavfi', '-i',
                        'sine=frequency=440:duration=1', '-af', f'volume={volume}',
                        str(root / (name + '.wav'))], check=True, capture_output=True, timeout=30)
    (root / 'project.json').write_text(json.dumps({'source': 'loud.wav', 'materials': ['frame.png'],
        'animations': ['FxCardA'], 'transitions': ['fade'],
        'sfx': [{'file': 'quiet.wav', 'at': 0, 'volume': 0.18}]}))
    return {'operation': 'videogates.run', 'audioPath': 'quiet.wav', 'manifestPath': 'project.json',
        'frames': [{'imagePath': 'frame.png', 'checks': [{'name': 'accent', 'region': [0, 0, 40, 20],
            'type': 'color', 'target': [34, 211, 238], 'min': 800}]}], 'outputPath': 'outputs/quiet-check.json'}


class GatesTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.request = fixture(self.root)

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request):
        return execute(self.root, request)['value']

    def test_real_audio_failure_then_rework_preserves_original_thresholds_and_cold_records(self):
        failed = self.call(self.request)
        self.assertFalse(failed['gatesPassed'])
        self.assertEqual([gate['passed'] for gate in failed['checks']], [True, False, True])
        self.assertIn('(需≥-3.0)', failed['checks'][1]['report'])
        passed = self.call({**self.request, 'audioPath': 'loud.wav', 'outputPath': 'outputs/loud-check.json'})
        self.assertTrue(passed['gatesPassed'])
        self.assertEqual(passed['semanticReview'], 'unverified')
        fresh = self.call({'operation': 'production.get', 'id': Path(passed['recordPath']).stem})
        self.assertEqual(fresh['record']['value'], passed)
        report = json.loads((self.root / passed['artifacts'][0]['path']).read_text())
        self.assertEqual(report['checks'], passed['checks'])

    def test_pixel_results_match_pristine_analyzer_and_manifest_missing_parts_fail(self):
        original = runpy.run_path(str(MODULES / 'vendor/skills/video-production/vendor/video-pipeline-sdk/gates/check_frames.py'))
        check = self.request['frames'][0]['checks'][0]
        assertions = [check, {'name': 'variance', 'region': [0, 0, 40, 20], 'type': 'variance', 'min': 12},
                      {'name': 'bright', 'region': [0, 0, 40, 20], 'type': 'bright', 'min': 1.5}]
        expected = original['analyze'](str(self.root / 'frame.png'), assertions)
        argv, runner = sys.argv.copy(), subprocess.run
        value = self.call({**self.request, 'audioPath': 'loud.wav',
                           'frames': [{'imagePath': 'frame.png', 'checks': assertions}]})
        for actual, (name, passed, report) in zip(value['checks'][-3:], expected):
            self.assertEqual(actual['passed'], bool(passed))
            self.assertEqual(actual['report'], name + ': ' + report)
        self.assertFalse(value['gatesPassed'])
        self.assertEqual(sys.argv, argv)
        self.assertIs(subprocess.run, runner)
        (self.root / 'project.json').write_text(json.dumps({'source': 'missing.mp4', 'sfx': []}))
        value = self.call({'operation': 'videogates.run', 'manifestPath': 'project.json', 'outputPath': 'outputs/incomplete.json'})
        self.assertFalse(value['gatesPassed'])
        self.assertIn('source 文件不存在', value['checks'][0]['report'])

    def test_trust_boundaries_and_overwrite_do_not_publish_or_record(self):
        for extra in [{'audioPath': '../outside.wav'}, {'ffmpeg': '/tmp/custom'},
                      {'outputPath': 'frame.png'}, {'frames': [{'imagePath': 'frame.png', 'checks': []}]},
                      {'frames': [{'imagePath': 'frame.png', 'checks': [{**self.request['frames'][0]['checks'][0], 'region': [-1, 0, 40, 20]}]}]}]:
            with self.assertRaises((ValueError, FileNotFoundError)):
                self.call({**self.request, **extra})
        self.assertFalse((self.root / 'outputs/production-records').exists())
        (self.root / 'project.json').write_text(json.dumps({'source': '../outside.wav'}))
        with self.assertRaises(ValueError):
            self.call(self.request)
        (self.root / 'outputs').mkdir(exist_ok=True)
        (self.root / 'outputs/quiet-check.json').write_text('owned')
        with self.assertRaises(ValueError):
            self.call(self.request)
        self.assertEqual((self.root / 'outputs/quiet-check.json').read_text(), 'owned')

    def approved_request(self, mode='forbidden'):
        manifest = self.root / 'project.json'
        metadata = json.loads(manifest.read_text())
        policy = {'mode': mode, 'approvalRef': 'sha256:' + 'a' * 64,
                  'designUri': 'file:///synthetic-approved-design.md', 'designSha256': 'sha256:' + 'b' * 64,
                  'manifestPath': 'project.json', 'manifestSha256': hashlib.sha256(manifest.read_bytes()).hexdigest(),
                  'sourceSha256': hashlib.sha256((self.root / metadata['source']).read_bytes()).hexdigest()}
        request = {**self.request, 'audioPath': 'loud.wav',
                   'designApproval': {'workflowRunId': 'run', 'nodeId': 'verify'}}
        return request, {'ORCA_EASEL_APPROVED_SFX_POLICY': json.dumps(policy)}

    def test_approved_forbidden_sfx_checks_absence_and_preserves_original_failure_report(self):
        manifest = json.loads((self.root / 'project.json').read_text())
        manifest['sfx'] = []
        (self.root / 'project.json').write_text(json.dumps(manifest))
        request, environment = self.approved_request()
        with patch.dict(os.environ, environment):
            value = self.call(request)
        self.assertTrue(value['gatesPassed'])
        self.assertIn("1 处不过 -> ['sfx 缺']", value['checks'][0]['report'])
        self.assertIn('approved design forbids added SFX', value['checks'][0]['report'])
        self.assertIn('pristine gate passed=false', value['checks'][0]['report'])
        self.assertIn('sha256:' + 'a' * 64, value['checks'][0]['report'])

    def test_forbidden_sfx_rejects_nonempty_effects_and_does_not_hide_missing_parts_or_bad_audio(self):
        request, environment = self.approved_request()
        with patch.dict(os.environ, environment):
            value = self.call(request)
        self.assertFalse(value['checks'][0]['passed'])
        self.assertIn('pristine gate passed=true', value['checks'][0]['report'])
        original_metadata = json.loads((self.root / 'project.json').read_text())
        for key in ['materials', 'animations', 'transitions', 'audio']:
            with self.subTest(key=key):
                metadata = json.loads(json.dumps(original_metadata))
                metadata['sfx'] = []
                if key != 'audio': metadata[key] = []
                (self.root / 'project.json').write_text(json.dumps(metadata))
                request, environment = self.approved_request()
                request.update(outputPath=f'outputs/no-hide-{key}.json')
                if key == 'audio': request['audioPath'] = 'quiet.wav'
                with patch.dict(os.environ, environment):
                    self.assertFalse(self.call(request)['gatesPassed'])

    def test_approval_is_host_only_and_default_required_sfx_keeps_original_validations(self):
        request, environment = self.approved_request('required')
        with patch.dict(os.environ, environment):
            self.assertTrue(self.call(request)['gatesPassed'])
        request['outputPath'] = 'outputs/no-owner.json'
        with patch.dict(os.environ, {'ORCA_EASEL_APPROVED_SFX_POLICY': ''}):
            with self.assertRaisesRegex(ValueError, 'approval'):
                self.call(request)
        metadata = json.loads((self.root / 'project.json').read_text())
        metadata['sfx'][0]['file'] = 'missing.wav'
        (self.root / 'project.json').write_text(json.dumps(metadata))
        request, environment = self.approved_request('required')
        request['outputPath'] = 'outputs/invalid-required.json'
        with patch.dict(os.environ, environment):
            self.assertFalse(self.call(request)['checks'][0]['passed'])
        metadata.update(sfx=[], sfxPolicy={'mode': 'none', 'reason': 'Tool failed'})
        (self.root / 'project.json').write_text(json.dumps(metadata))
        self.assertFalse(self.call({**self.request, 'outputPath': 'outputs/self-declared.json'})['checks'][0]['passed'])

    def test_undecodable_audio_fails_operation_instead_of_passing_or_publishing(self):
        (self.root / 'broken.mp4').write_text('not media')
        with self.assertRaisesRegex(ValueError, 'decode'):
            self.call({'operation': 'videogates.run', 'audioPath': 'broken.mp4', 'outputPath': 'outputs/broken.json'})
        self.assertFalse((self.root / 'outputs/broken.json').exists())
        self.assertFalse((self.root / 'outputs/production-records').exists())


if __name__ == '__main__':
    unittest.main()
