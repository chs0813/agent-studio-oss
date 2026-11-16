"""Selected media diagnostics must remain read-only and avoid unrelated runtimes."""
import os
from importlib.metadata import PackageNotFoundError
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'))

from content_paths import ContentPaths
import content_environment
import content_bridge


class EnvironmentCheck(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.paths = ContentPaths(Path(self.directory.name))

    def test_only_selected_audio_tools_are_probed(self):
        binaries = {name: {'path': '/tools/' + name, 'sha256': 'a' * 64}
                    for name in ['ffmpeg', 'ffprobe']}
        def version(args, **kwargs):
            self.assertEqual(args[1:], ['-version'])
            return SimpleNamespace(returncode=0, stdout=Path(args[0]).name + ' version test', stderr='')
        with patch.object(content_environment, 'tools', return_value=binaries) as tools, \
             patch.object(content_environment.subprocess, 'run', side_effect=version) as run, \
             patch.object(content_environment, 'model_reference', side_effect=AssertionError('Unselected ASR')):
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['audio.run']})
        tools.assert_called_once_with('AUDIO')
        self.assertEqual(run.call_count, 2)
        self.assertEqual([row['status'] for row in result['checks']], ['passed', 'passed'])
        self.assertFalse((self.paths.root / 'media-bindings.json').exists())

    def test_unknown_and_empty_selections_fail_before_probing(self):
        with patch.object(content_environment, 'tools') as tools:
            for capabilities in [[], ['audio.run', 'unknown'], ['audio.run', 'audio.run']]:
                with self.assertRaises(ValueError):
                    content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': capabilities})
        tools.assert_not_called()

    def test_explicit_missing_binary_is_reported_without_fallback(self):
        with patch.dict(os.environ, {'ORCA_EASEL_AUDIO_FFMPEG': str(Path(self.directory.name) / 'missing')}):
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['audio.run']})
        self.assertEqual(result['checks'][0]['status'], 'failed')
        self.assertIn('ffmpeg', result['checks'][0]['detail'])

    def test_binary_failure_does_not_report_ready(self):
        binary = {'ffmpeg': {'path': '/tools/ffmpeg', 'sha256': 'a' * 64}}
        with patch.object(content_environment, 'tools', return_value=binary), \
             patch.object(content_environment.subprocess, 'run', return_value=SimpleNamespace(returncode=1, stdout='', stderr='failed')):
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['video.run']})
        self.assertEqual(result['checks'][0]['status'], 'failed')

    def test_asr_missing_model_is_not_treated_as_missing_python(self):
        with patch.object(content_environment, 'tools', side_effect=ValueError('missing video tool')), \
             patch.object(content_environment, 'model_reference', side_effect=ValueError('ASR local model is not ready')) as models:
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['asr.run'], 'model': 'small'})
        models.assert_called_once_with('small')
        row = next(row for row in result['checks'] if row['name'] == 'asr.model')
        self.assertEqual(row['status'], 'failed')
        self.assertIn('small', row['detail'])

    def test_selected_remotion_uses_existing_runtime_without_rendering(self):
        runtime = Mock(return_value=(Path('/runtime'), {'node': {'path': '/node', 'sha256': 'a' * 64}}))
        with patch.dict(sys.modules, {'content_remotion': SimpleNamespace(runtime=runtime)}):
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['motion.render'], 'renderer': 'remotion'})
        runtime.assert_called_once_with()
        self.assertEqual(result['checks'][0]['backend'], 'remotion-motion')
        self.assertEqual(result['checks'][0]['status'], 'passed')

    def test_asr_package_failure_retains_its_actual_cause(self):
        with patch.object(content_environment, 'tools', side_effect=ValueError('missing video tool')), \
             patch.object(content_environment, 'model_reference', side_effect=PackageNotFoundError('faster-whisper')):
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['asr.run']})
        row = next(row for row in result['checks'] if row['name'] == 'asr.model')
        self.assertEqual(row['status'], 'failed')
        self.assertIn('faster-whisper', row['detail'])

    def test_asr_prerequisite_check_does_not_load_the_model(self):
        import asr_runtime
        with patch.object(content_environment, 'tools', side_effect=ValueError('missing video tool')), \
             patch.object(content_environment, 'model_reference', return_value={}), \
             patch.object(asr_runtime, 'load', side_effect=AssertionError('Must not load models')) as load:
            result = content_environment.execute(self.paths, {'operation': 'environment.check', 'capabilities': ['asr.run']})
        row = next(row for row in result['checks'] if row['name'] == 'asr.model')
        self.assertEqual(row['status'], 'passed')
        self.assertIn('no inference', row['detail'])
        load.assert_not_called()

    def test_bridge_preserves_original_read_envelope_without_production_records(self):
        with patch.object(content_environment, 'tools', side_effect=ValueError('missing audio tool')), \
             patch.object(ContentPaths, 'lock', side_effect=AssertionError('Read diagnostics must not hold the writer lock')):
            result = content_bridge.execute(self.paths.workspace, {'operation': 'environment.check', 'capabilities': ['audio.run']})
        self.assertEqual(result['module'], 'easel.content')
        self.assertEqual(result['value']['kind'], 'environment_check')
        self.assertEqual(result['value']['checks'][0]['status'], 'failed')
        self.assertEqual(set(result['sourceHashes']), {'persona.py', 'templates.py'})
        self.assertFalse((self.paths.workspace / 'outputs' / 'production-records').exists())
        self.assertFalse((self.paths.root / 'selection.json').exists())
        self.assertFalse((self.paths.root / 'media-bindings.json').exists())


if __name__ == '__main__':
    unittest.main()
