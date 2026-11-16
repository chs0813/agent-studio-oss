"""Physical asset organization, reference protection and metadata rollback."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='studio-asset-archive-')
        self.workspace = Path(self.temp.name)
        (self.workspace / 'outputs/drafts').mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    def call(self, operation='assets.organize', **fields):
        result = subprocess.run([sys.executable, '-S', str(MODULES / 'content_bridge.py'),
                                 '--workspace', str(self.workspace), '--request',
                                 json.dumps({'operation': operation, **fields})],
                                capture_output=True, text=True)
        if result.returncode:
            raise ValueError(result.stderr)
        return json.loads(result.stdout)['value']

    def file(self, name, text='原素材'):
        p = self.workspace / 'outputs/drafts' / name
        p.write_text(text, encoding='utf-8')
        return p

    def trusted(self, **fields):
        return self.call(_referenceCheckVerified=True, _protectedPaths=[], **fields)

    def test_raw_preview_does_not_admit_an_unchecked_physical_move(self):
        source = self.file('xhs-note-20261011.md')
        plan = self.call()
        self.assertEqual(plan['referenceCheck'], 'unavailable')
        self.assertEqual(plan['moved'], 0)
        with self.assertRaises(ValueError):
            self.call(apply=True, expectedPlanHash=plan['planHash'])
        self.assertEqual(source.read_text(), '原素材')

    def test_apply_moves_bytes_preserves_identity_tags_selection_and_is_idempotent(self):
        source = self.file('xhs-note-20261011.md', '摄影三脚架')
        record = self.call('assets.scan')['items'][0]
        self.call('assets.tag', id=record['id'], add=['摄影'])
        self.call('assets.select', ids=[record['id']])
        plan = self.trusted(path='drafts')
        self.assertTrue(source.exists())
        result = self.trusted(path='drafts', apply=True, expectedPlanHash=plan['planHash'])
        self.assertEqual(result['moved'], 1)
        self.assertFalse(source.exists())
        target = self.workspace / 'outputs/2026-10-11/xiaohongshu/note' / source.name
        self.assertEqual(target.read_text(), '摄影三脚架')
        saved = self.call('assets.get', id=record['id'])['entry']
        self.assertEqual(saved['path'], target.relative_to(self.workspace).as_posix())
        self.assertEqual(saved['tags'], ['摄影'])
        self.assertEqual(saved['sha256'], 'sha256:' + hashlib.sha256(target.read_bytes()).hexdigest())
        self.assertEqual(self.call('assets.list')['selected'], [record['id']])
        again = self.trusted()
        self.assertEqual(self.trusted(apply=True, expectedPlanHash=again['planHash'])['moved'], 0)
        self.assertFalse((self.workspace / 'outputs/INDEX.json').exists())
        self.assertFalse((self.workspace / 'outputs/tags.json').exists())

    def test_retained_and_production_references_never_change_their_file_uri(self):
        source = self.file('xhs-note-20261011.md')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / ('1' * 32 + '.json')).write_text(json.dumps({
            'value': {'artifacts': [{'path': source.relative_to(self.workspace).as_posix()}]}}))
        plan = self.trusted()
        self.assertTrue(all(p['status'] == 'protected' for p in plan['items']))
        self.assertEqual(self.trusted(apply=True, expectedPlanHash=plan['planHash'])['moved'], 0)
        other = self.file('weibo-20261011.md')
        plan = self.call(_referenceCheckVerified=True,
                         _protectedPaths=[other.relative_to(self.workspace).as_posix()])
        self.assertTrue(all(p['status'] == 'protected' for p in plan['items']))
        self.assertTrue(source.exists() and other.exists())

    def test_host_runtime_paths_do_not_block_retained_asset_preview(self):
        source = self.file('retained.md')
        dependency = self.file('workspace-dependency.txt')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / 'video.json').write_text(json.dumps({'value': {
            'runtimeTools': {'ffmpeg': {'path': sys.executable}},
            'runtimeModel': {'path': str(Path(sys.executable).parent)},
            'modelAvailability': {'fixture-only': {
                'ready': True, 'path': str(Path(sys.executable).parent)}},
            'auxiliaryFiles': [{'path': sys.executable},
                               {'path': dependency.relative_to(self.workspace).as_posix()}],
            'artifacts': [{'path': source.relative_to(self.workspace).as_posix()}],
        }}))
        plan = self.trusted()
        self.assertTrue(all(item['status'] == 'protected' for item in plan['items']))
        applied = self.trusted(apply=True, expectedPlanHash=plan['planHash'])
        self.assertEqual(applied['moved'], 0)
        self.assertEqual(source.read_text(), '原素材')
        self.assertEqual(dependency.read_text(), '原素材')

    def test_script_narration_and_expected_outputs_keep_their_paths(self):
        script = self.file('script.md')
        narration = self.file('narration.txt')
        planned = self.file('planned.md')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / 'script-check.json').write_text(json.dumps({'value': {
            'kind': 'script_check', 'scriptPath': str(script.resolve()),
            'narration': {'origin': 'narration-file',
                          'path': narration.relative_to(self.workspace).as_posix()},
        }}))
        (records / 'script-task.json').write_text(json.dumps({'value': {
            'kind': 'script_task', 'expectedOutputs': {
                'script': planned.relative_to(self.workspace).as_posix(),
                'narration': narration.relative_to(self.workspace).as_posix(),
            },
        }}))
        plan = self.trusted()
        self.assertTrue(all(item['status'] == 'protected' for item in plan['items']))
        applied = self.trusted(apply=True, expectedPlanHash=plan['planHash'])
        self.assertEqual(applied['moved'], 0)
        self.assertTrue(all(path.is_file() for path in [script, narration, planned]))

    def test_input_hash_keys_protect_original_note_and_media_sources(self):
        sources = [self.file('note.md'), self.file('meta.json'), self.file('source.png')]
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / 'input-map.json').write_text(json.dumps({'value': {
            'inputHashes': {p.relative_to(self.workspace).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                            for p in sources},
            'sourceHashes': {'content_xhs_note.py': 'host-code-evidence'},
        }}))
        plan = self.trusted()
        self.assertTrue(all(item['status'] == 'protected' for item in plan['items']))
        applied = self.trusted(apply=True, expectedPlanHash=plan['planHash'])
        self.assertEqual(applied['moved'], 0)
        self.assertTrue(all(p.is_file() for p in sources))

    def test_input_hash_map_escape_and_invalid_metadata_preserve_sources(self):
        source = self.file('preserved.md')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        record = records / 'input-map.json'
        for value in [{'../outside.md': 'hash'}, {str(Path(sys.executable).resolve()): 'hash'}, []]:
            with self.subTest(inputHashes=value):
                record.write_text(json.dumps({'value': {'inputHashes': value}}))
                with self.assertRaises(ValueError):
                    self.trusted()
                self.assertEqual(source.read_text(), '原素材')

    def test_relative_reference_escape_still_stops_organization(self):
        source = self.file('preserved.md')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / 'invalid.json').write_text(json.dumps({'value': {
            'artifacts': [{'path': '../outside.md'}],
        }}))
        with self.assertRaisesRegex(ValueError, 'outside the execution workspace'):
            self.trusted()
        self.assertEqual(source.read_text(), '原素材')

    def test_absolute_business_reference_escape_is_not_ignored_as_host_evidence(self):
        source = self.file('preserved.md')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / 'invalid.json').write_text(json.dumps({'value': {
            'artifacts': [{'path': sys.executable}],
        }}))
        with self.assertRaisesRegex(ValueError, 'outside the execution workspace'):
            self.trusted()
        self.assertEqual(source.read_text(), '原素材')

    def test_invalid_auxiliary_metadata_stops_before_any_move(self):
        source = self.file('preserved.md')
        records = self.workspace / 'outputs/production-records'
        records.mkdir()
        (records / 'invalid.json').write_text(json.dumps({'value': {'auxiliaryFiles': None}}))
        with self.assertRaisesRegex(ValueError, 'auxiliary metadata is invalid'):
            self.trusted()
        self.assertEqual(source.read_text(), '原素材')

    def test_conflicts_identical_targets_and_changed_plan_do_not_overwrite(self):
        source = self.file('xhs-20261011.md')
        target = self.workspace / 'outputs/2026-10-11/xiaohongshu/text' / source.name
        target.parent.mkdir(parents=True)
        target.write_text('已有不同内容')
        plan = self.trusted(path='drafts')
        self.assertEqual(plan['items'][0]['status'], 'conflict')
        self.assertEqual(self.trusted(path='drafts', apply=True, expectedPlanHash=plan['planHash'])['moved'], 0)
        self.assertEqual(target.read_text(), '已有不同内容')
        target.write_bytes(source.read_bytes())
        self.assertEqual(self.trusted(path='drafts')['items'][0]['status'], 'skip_identical')
        source.write_text('变更后的内容')
        with self.assertRaises(ValueError):
            self.trusted(path='drafts', apply=True, expectedPlanHash=plan['planHash'])
        self.assertEqual(source.read_text(), '变更后的内容')
        with self.assertRaises(ValueError):
            self.trusted(path='../../')

    def test_metadata_write_failure_keeps_source_and_removes_owned_destination(self):
        source = self.file('weibo-20261011.md')
        self.call('assets.scan')
        index = self.workspace / '.easel-studio/assets.json'
        before = index.read_bytes()
        plan = self.trusted(path='drafts')
        sys.path.insert(0, str(MODULES))
        import content_bridge
        import content_asset_archive
        with patch.object(content_asset_archive, 'atomic_json', side_effect=OSError('fixture disk error')):
            result = content_bridge.execute(self.workspace, {
                'operation': 'assets.organize', 'path': 'drafts', 'apply': True,
                'expectedPlanHash': plan['planHash'], '_referenceCheckVerified': True,
                '_protectedPaths': []})
        self.assertEqual(result['value']['moved'], 0)
        self.assertEqual(len(result['value']['failures']), 1)
        self.assertEqual(index.read_bytes(), before)
        self.assertEqual(source.read_text(), '原素材')
        self.assertFalse((self.workspace / plan['items'][0]['targetPath']).exists())

    def test_source_unlink_failure_rolls_back_index_and_owned_link(self):
        source = self.file('weibo-20261011.md')
        self.call('assets.scan')
        index = self.workspace / '.easel-studio/assets.json'
        before = index.read_bytes()
        plan = self.trusted(path='drafts')
        sys.path.insert(0, str(MODULES))
        import content_bridge
        unlink = Path.unlink

        def fail_source(path, *args, **kwargs):
            if path == source.resolve():
                raise OSError('fixture source unlink failure')
            return unlink(path, *args, **kwargs)

        with patch.object(Path, 'unlink', fail_source):
            result = content_bridge.execute(self.workspace, {
                'operation': 'assets.organize', 'path': 'drafts', 'apply': True,
                'expectedPlanHash': plan['planHash'], '_referenceCheckVerified': True,
                '_protectedPaths': []})
        self.assertEqual(result['value']['moved'], 0)
        self.assertEqual(len(result['value']['failures']), 1)
        self.assertEqual(index.read_bytes(), before)
        self.assertTrue(source.exists())
        self.assertFalse((self.workspace / plan['items'][0]['targetPath']).exists())


if __name__ == '__main__':
    unittest.main()
