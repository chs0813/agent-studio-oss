"""Local import closure and no-write preflight; no network, provider or publisher calls."""
import importlib.util
import json
from pathlib import Path
import sys
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'config/scripts'))
from factory_imports import external_modules, resolve_import_closure


def resolve(sources, entry, **kwargs):
    files = {'skills/video/scripts/assemble.py': entry}
    report = resolve_import_closure(sources.__getitem__, set(sources), files,
                                    set(files), external_modules('Pillow>=10\nPyYAML>=6'),
                                    {}, [], **kwargs)
    return report, files


class ClosureTest(unittest.TestCase):
    def test_installed_bundle_mode_never_exposes_writes(self):
        with tempfile.TemporaryDirectory(prefix='easel-readonly-report-') as directory:
            for option in ('--write', '--init', '--refresh-manifests'):
                result = subprocess.run([sys.executable, str(ROOT / 'config/scripts/factory-sync-upstream.py'),
                    '--bundle-root', directory, option], capture_output=True, text=True)
                self.assertEqual(result.returncode, 2)
                self.assertIn('restricted to read-only reports', result.stderr)
                self.assertEqual(list(Path(directory).iterdir()), [])

    def test_new_artifact_checkpoints_and_transitive_shared_dependency(self):
        entry = 'skills/builtin/video/scripts/assemble.py'
        sources = {entry: 'from artifact_checkpoints import checkpoint\nfrom PIL import Image',
                   'skills/shared/scripts/artifact_checkpoints.py': 'from checkpoint_storage import encode',
                   'skills/shared/scripts/checkpoint_storage.py': 'import json'}
        report, files = resolve(sources, entry)
        self.assertEqual(report['unresolvedImports'], [])
        self.assertEqual({item['file'] for item in report['addedShared']},
                         {'shared/scripts/artifact_checkpoints.py', 'shared/scripts/checkpoint_storage.py'})
        self.assertEqual(files['shared/scripts/artifact_checkpoints.py'], 'skills/shared/scripts/artifact_checkpoints.py')

    def test_sys_path_relative_helper_and_missing_import(self):
        entry = 'skills/builtin/video/scripts/assemble.py'
        sources = {entry: "from pathlib import Path\nimport sys\nsys.path.insert(0,str(Path(__file__).resolve().parents[1]/'helpers'))\nfrom local_tool import run",
                   'skills/builtin/video/helpers/local_tool.py': 'from missing_checkpoint import save'}
        report, files = resolve(sources, entry)
        self.assertIn('skills/video/helpers/local_tool.py', files)
        self.assertEqual(report['unresolvedImports'][0]['module'], 'missing_checkpoint')

    def test_reference_only_doctor_does_not_pull_excluded_cli(self):
        entry = 'easel/commands/doctor.py'
        files = {entry: entry}
        sources = {entry: 'from easel.gateway import run', 'easel/gateway.py': 'import os'}
        report = resolve_import_closure(sources.__getitem__, set(sources), files, set(files), set(), {}, [])
        self.assertEqual(report['referenceOnly'], [entry])
        self.assertEqual(report['unresolvedImports'], [])
        self.assertNotIn('easel/gateway.py', files)

    def test_write_preflight_blocks_before_any_local_file_access(self):
        spec = importlib.util.spec_from_file_location('factory_sync_under_test', ROOT / 'config/scripts/factory-sync-upstream.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        original = module.sync
        for field, value in [('unresolvedImports', [{'file': 'assemble.py', 'module': 'artifact_checkpoints'}]),
                             ('conflicts', [{'file': 'doc_convert.py'}]),
                             ('derivedSourcesChanged', [{'file': 'planning_routes.py'}])]:
            with self.subTest(field=field), tempfile.TemporaryDirectory() as folder:
                sentinel = Path(folder) / 'unchanged'
                sentinel.write_bytes(b'original bytes')
                report = {'conflicts': [], 'removed': [], 'unresolvedImports': [], 'derivedSourcesChanged': []}
                report[field] = value
                with patch.object(module, 'sync', return_value=report), patch.object(module, 'STATE', Path(folder) / 'absent.json'):
                    with self.assertRaisesRegex(ValueError, 'before writes'):
                        original(Path(folder), 'pinned', True)
                self.assertEqual(sentinel.read_bytes(), b'original bytes')
                self.assertFalse((Path(folder) / 'absent.json').exists())


if __name__ == '__main__':
    unittest.main()
