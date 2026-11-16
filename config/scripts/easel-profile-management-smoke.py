"""Original six-field profile owner, append/dedup, export and five-dimension comparison."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
FIELDS = ['identity', 'style', 'audience', 'platforms', 'preferences', 'memory']


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='studio-profile-management-')
        self.workspace = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def call(self, operation, **fields):
        result = subprocess.run([sys.executable, '-S', str(MODULES / 'content_bridge.py'),
                                 '--workspace', str(self.workspace), '--request',
                                 json.dumps({'operation': operation, **fields})],
                                capture_output=True, text=True)
        if result.returncode:
            raise ValueError(result.stderr)
        return json.loads(result.stdout)['value']

    def test_create_uses_original_templates_without_overwriting_existing_profiles(self):
        self.call('profiles.create', name='摄影')
        for field in FIELDS:
            filename = field + '.md'
            actual = self.workspace / '.easel-studio/profiles/摄影' / filename
            self.assertEqual(actual.read_bytes(), (MODULES / 'vendor/shared/profile-templates' / filename).read_bytes())
        self.call('profiles.writeFile', name='摄影', filename='identity.md', content='已有定位')
        with self.assertRaises(ValueError):
            self.call('profiles.create', name='摄影')
        self.assertEqual(self.call('profiles.readFile', name='摄影', filename='identity.md')['content'], '已有定位')
        self.call('profiles.select', name='摄影')
        self.assertEqual(self.call('profiles.list')['selected'], '摄影')
        self.assertIn('已有定位', self.call('profiles.context')['content'])
        self.assertFalse((self.workspace / 'profiles').exists())

    def test_memory_appends_once_preserves_history_and_survives_new_process(self):
        self.call('profiles.create', name='摄影')
        self.call('profiles.writeFile', name='摄影', filename='memory.md', content='# 历史记忆\n- 保留原记录\n')
        fields = dict(name='摄影', discovery='三脚架示例更容易理解', recommendation='后续讲解保留步骤', dataSource='用户口述')
        first = self.call('profiles.memoryUpdate', **fields)
        second = self.call('profiles.memoryUpdate', **fields)
        self.assertTrue(first['appended'])
        self.assertFalse(second['appended'])
        self.assertEqual(first['sha256'], second['sha256'])
        self.assertIsNone(second['entry'])
        content = self.call('profiles.readFile', name='摄影', filename='memory.md')['content']
        self.assertTrue(content.startswith('# 历史记忆\n- 保留原记录\n'))
        self.assertEqual(content.count('- 发现：三脚架示例更容易理解'), 1)
        with self.assertRaises(ValueError):
            self.call('profiles.memoryUpdate', **{**fields, 'dataSource': 'invented'})
        self.assertEqual(self.call('profiles.readFile', name='摄影', filename='memory.md')['content'], content)

    def test_export_and_five_dimensional_diff_keep_inputs_and_reject_overwrite(self):
        for name in ['摄影', '课程']:
            self.call('profiles.create', name=name)
        self.call('profiles.writeFile', name='课程', filename='style.md', content='课程风格调整')
        difference = self.call('profiles.diff', name='摄影', otherName='课程')
        self.assertEqual(len(difference['fields']), 5)
        self.assertEqual([f['filename'] for f in difference['fields'] if not f['identical']], ['style.md'])
        self.assertIn('课程风格调整', next(f for f in difference['fields'] if f['filename'] == 'style.md')['diff'])
        exported = self.call('profiles.export', name='课程', outputPath='outputs/profile-export.md')
        path = self.workspace / exported['output']['path']
        self.assertEqual(exported['output']['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(exported['output']['byteLength'], path.stat().st_size)
        self.assertIn('课程风格调整', path.read_text())
        with self.assertRaises(ValueError):
            self.call('profiles.export', name='课程', outputPath='outputs/profile-export.md')
        with self.assertRaises(ValueError):
            self.call('profiles.export', name='课程', outputPath='../outside.md')
        with self.assertRaises(ValueError):
            self.call('profiles.diff', name='摄影', otherName='../../outside')

    def test_large_memory_receipt_is_bounded_and_atomic_failure_keeps_prior_bytes(self):
        self.call('profiles.create', name='摄影')
        path = self.workspace / '.easel-studio/profiles/摄影/memory.md'
        prior = '# 历史\n' + 'a' * (3 * 1024 * 1024)
        path.write_text(prior, encoding='utf-8')
        result = self.call('profiles.memoryUpdate', name='摄影', discovery='三脚架',
                           recommendation='分步骤', dataSource='用户口述')
        self.assertLess(len(json.dumps(result)), 2000)
        self.assertTrue(path.read_text().startswith(prior))
        self.assertEqual(result['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
        before = path.read_bytes()
        sys.path.insert(0, str(MODULES))
        import content_bridge
        import content_profile_management
        from unittest.mock import patch
        with patch.object(content_profile_management, 'atomic_text', side_effect=OSError('fixture disk error')):
            with self.assertRaises(OSError):
                content_bridge.execute(self.workspace, {'operation': 'profiles.memoryUpdate',
                    'name': '摄影', 'discovery': '新的发现', 'recommendation': '保留原文',
                    'dataSource': '用户口述'})
        self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
