"""Actual selected Python and FFmpeg prerequisites, without a Studio/Agent startup."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
import content_studio_doctor
from content_paths import ContentPaths


class DoctorTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def test_selected_python_without_media_never_reads_models_or_starts_tools(self):
        with patch.object(content_studio_doctor, 'media_check', side_effect=AssertionError('unexpected media probe')):
            value = execute(self.root, {'operation': 'environment.doctor'})
        self.assertEqual(value['value']['status'], 'passed')
        self.assertEqual([row['id'] for row in value['value']['checks']], ['media.python', 'media.python-venv'])
        self.assertIn('easel/commands/doctor.py', value['sourceHashes'])
        self.assertFalse(value['value']['taskExecutionVerified'])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_selected_ffmpeg_and_missing_asr_supply_are_real_dependency_results(self):
        value = execute(self.root, {'operation': 'environment.doctor', 'media': {
            'operation': 'environment.check', 'capabilities': ['video.run']}})['value']
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(len(value['media']['checks']), 2)
        value = execute(self.root, {'operation': 'environment.doctor', 'media': {
            'operation': 'environment.check', 'capabilities': ['asr.run'], 'model': 'studio-doctor-missing-fixture'}})['value']
        self.assertEqual(value['status'], 'failed')
        self.assertTrue(any(row['status'] == 'failed' for row in value['media']['checks']))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_missing_python_prerequisite_is_not_overridden_by_no_media_selection(self):
        with patch.object(content_studio_doctor.importlib.util, 'find_spec', return_value=None):
            value = content_studio_doctor.execute(ContentPaths(self.root), {'operation': 'environment.doctor'})
        self.assertEqual(value['status'], 'failed')
        self.assertEqual(value['checks'][1]['status'], 'failed')

    def test_unknown_fields_and_invalid_media_are_not_dispatched(self):
        for extra in [{'systems': ['codex']}, {'hostSnapshot': {}}, {'media': None},
                      {'media': {'operation': 'video.run', 'capabilities': ['video.run']}}]:
            with self.assertRaises(ValueError):
                execute(self.root, {'operation': 'environment.doctor', **extra})


if __name__ == '__main__':
    unittest.main()
