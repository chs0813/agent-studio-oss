"""Verify real task dependencies and the existing template writer across fresh processes."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
import content_skill_tasks
import content_skills
from content_paths import ContentPaths


class ReusableTasks(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.workspace = Path(self.temporary.name)

    def call(self, operation, **params):
        result = subprocess.run(
            [sys.executable, '-S', str(MODULES / 'content_bridge.py'),
             '--workspace', str(self.workspace)],
            input=json.dumps({'operation': operation, **params}), text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)['value']

    def test_style_reference_is_complete_and_hash_checked(self):
        task = self.call('skills.prepare', name='style-transfer', input='保留299元，改成口语风格')
        original = MODULES / 'vendor/skills/style-transfer/references/style-rules.md'
        self.assertIn(original.read_text(), task['prompt'])
        self.assertEqual(task['references'][0]['sha256'],
                         'sha256:' + hashlib.sha256(original.read_bytes()).hexdigest())
        entry = next(item for item in content_skills.catalogue() if item['name'] == 'style-transfer')
        with self.assertRaisesRegex(ValueError, 'resource hash mismatch'):
            content_skill_tasks.prepare(
                ContentPaths(self.workspace), {'input': '口语风格'},
                content_skills.read(entry),
                [{'filename': 'references/style-rules.md', 'sha256': '0' * 64}])

    def test_template_task_reuses_existing_writer_and_persisted_index(self):
        task = self.call('skills.prepare', name='template-library', input='保存并使用摄影课模板')
        self.assertIn('模板共享接线', task['prompt'])
        self.assertIn('orca factory call', task['prompt'])
        self.call('templates.save', name='摄影课', category='general',
                  content='{{品牌}}课程{{次数}}次，每次{{分钟}}分钟，{{费用}}元。')
        with self.assertRaises(AssertionError):
            self.call('templates.save', name='摄影课', content='不能覆盖')
        used = self.call('templates.use', name='摄影课',
                         values={'品牌': '社区摄影', '次数': 4, '分钟': 90, '费用': 299},
                         outputPath='outputs/course.md')
        actual = (self.workspace / 'outputs/course.md').read_text()
        self.assertIn('299元', actual)
        self.assertEqual(used['output']['sha256'],
                         'sha256:' + hashlib.sha256(actual.encode()).hexdigest())
        saved = self.call('templates.get', name='摄影课')
        self.assertEqual(saved['entry']['usage_count'], 1)
        before = saved['content']
        with self.assertRaises(AssertionError):
            self.call('templates.use', name='摄影课', values={}, outputPath='outputs/course.md')
        self.assertEqual(self.call('templates.get', name='摄影课')['entry']['usage_count'], 1)
        self.assertEqual(self.call('templates.get', name='摄影课')['content'], before)


if __name__ == '__main__':
    unittest.main()
