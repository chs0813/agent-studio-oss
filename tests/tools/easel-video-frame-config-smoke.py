"""Original checks.json + transition threshold through real shared frame/quality owners."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
FRAME_FIXTURE = Path(__file__).with_name('easel-remotion-frames-smoke.py')


class FrameConfigTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='studio-frame-config-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        runpy.run_path(str(FRAME_FIXTURE))['fixture'](self.root)

    def call(self, request, *, success=True):
        reply = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(self.root)],
                               input=json.dumps(request), capture_output=True, text=True, timeout=240)
        self.assertEqual(reply.returncode, 0 if success else 2, reply.stderr)
        return json.loads(reply.stdout)['value'] if success else reply.stderr

    def render(self):
        return self.call({'operation': 'motion.frames', 'projectPath': 'react', 'compositionId': 'Exact',
                          'frames': [0, 15], 'outputPath': 'outputs/source-frames.json'})

    def config(self, value, checks, output='outputs/checks.json', **fields):
        (self.root / 'checks.json').write_text(json.dumps(checks))
        return {'operation': 'videogates.run', 'frameRecordId': Path(value['recordPath']).stem,
                'frameChecksPath': 'checks.json', 'outputPath': output, **fields}

    def test_original_frames_defaults_failed_missing_frames_and_cold_reports(self):
        value = self.render()
        checks = [{'frame': 15, 'name': 'blue', 'type': 'color', 'target': [0, 0, 255], 'dist': 1,
                   'region': [100, 100, 200, 150], 'min': 5000},
                  {'type': 'color', 'target': [255, 0, 0], 'dist': 1, 'region': [100, 100, 200, 150], 'min': 5000}]
        result = self.call(self.config(value, checks))
        self.assertTrue(result['gatesPassed'])
        self.assertEqual(len(result['checks']), 2)
        self.assertIn('checks.json', result['inputHashes'])
        self.assertIn(value['recordPath'], result['inputHashes'])
        for artifact in result['artifacts']:
            self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256((self.root / artifact['path']).read_bytes()).hexdigest())
        cold = self.call({'operation': 'production.get', 'id': Path(result['recordPath']).stem})
        self.assertEqual(cold['record']['value'], result)
        missing = self.call(self.config(value, [{'frame': 29}], 'outputs/missing.json'))
        self.assertFalse(missing['gatesPassed'])
        self.assertIn('29 was not rendered', missing['checks'][0]['report'])
        self.assertTrue((self.root / 'outputs/missing.json').is_file())

    def test_original_config_groups_and_declared_threshold_are_not_truncated(self):
        value = self.render()
        checks = [{'frame': 0, 'name': str(n), 'type': 'color', 'target': [255, 0, 0],
                   'region': [100, 100, 200, 150], 'min': 5000} for n in range(12)]
        self.assertEqual(len(self.call(self.config(value, checks))['checks']), 12)
        red, blue = [item['imagePath'] for item in value['frames']]
        failed = self.call({'operation': 'videogates.run', 'transitionPairs': [[red, blue]],
                            'transitionThreshold': 1.1, 'outputPath': 'outputs/strict.json'})
        self.assertFalse(failed['gatesPassed'])
        zero = self.call({'operation': 'videogates.run', 'transitionPairs': [[red, red]],
                          'transitionThreshold': 0, 'outputPath': 'outputs/zero.json'})
        self.assertTrue(zero['gatesPassed'])
        self.assertEqual(zero['semanticReview'], 'unverified')
        print(json.dumps({'evidence': 'original_frame_config', 'checksProcessed': 12,
                          'customThreshold1_1Passed': failed['gatesPassed'],
                          'declaredThreshold0Passed': zero['gatesPassed'],
                          'semanticReview': zero['semanticReview']}), flush=True)

    def test_mutated_frame_and_incomplete_or_invalid_configs_are_rejected(self):
        value = self.render()
        request = self.config(value, [{'frame': 0, 'type': 'bright', 'region': [0, 0, 10, 10], 'min': 0}])
        for fields in [{'frameRecordId': None}, {'frameChecksPath': None},
                       {'transitionThreshold': True}, {'transitionThreshold': 0.06}]:
            self.call({**request, **fields}, success=False)
        target = self.root / value['frames'][0]['imagePath']
        target.write_bytes(b'changed')
        self.assertIn('changed after export', self.call(request, success=False))
        self.assertFalse((self.root / 'outputs/checks.json').exists())


if __name__ == '__main__':
    unittest.main()
