"""Original writing-voice resources and the existing workspace/profile boundary."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths
from content_skills import execute


class WritingVoiceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-writing-voice-')
        self.paths = ContentPaths(Path(self.temp.name))

    def tearDown(self):
        self.temp.cleanup()

    def test_original_resources_and_output_contract(self):
        task = execute(self.paths, {'operation': 'skills.prepare',
            'name': 'skill-voice-builder', 'input': '建立个人文风画像，use samples'})
        root = MODULES / 'vendor/skills/skill-voice-builder'
        for filename in ['SKILL.md', 'references/interview-questions.md',
                         'references/voice-analysis-dimensions.md', 'references/sample-content.md']:
            self.assertIn((root / filename).read_text(), task['prompt'])
        self.assertEqual(len(task['references']), 4)
        for reference in task['references']:
            path = root / reference['filename']
            self.assertEqual(reference['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
        for expected in ['不是配音', '不得把默认样本当成用户本人', '至少3篇',
                         'about-me.md', 'voice.md', '不自动覆盖', '未回答', '后续任务']:
            self.assertIn(expected, task['prompt'])
        self.assertFalse((self.paths.workspace / 'about-me.md').exists())
        self.assertFalse((self.paths.workspace / 'voice.md').exists())

    def test_existing_profile_read_only_context_and_fresh_process(self):
        from content_profiles import execute as profiles
        profiles(self.paths, {'operation': 'profiles.create', 'name': '摄影'})
        profiles(self.paths, {'operation': 'profiles.writeFile', 'name': '摄影',
            'filename': 'style.md', 'content': '# 原文风\n先讲操作，再说明限制。'})
        profiles(self.paths, {'operation': 'profiles.select', 'name': '摄影'})
        before = {str(p): p.read_bytes() for p in self.paths.workspace.rglob('*') if p.is_file()}
        request = {'operation': 'skills.prepare', 'name': 'skill-voice-builder', 'input': '已有画像，补充文风'}
        task = execute(self.paths, request)
        self.assertEqual(task['profile'], '摄影')
        self.assertIn('先讲操作，再说明限制', task['prompt'])
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.paths.workspace)], input=json.dumps(request),
            text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout)['value'], task)
        after = {str(p): p.read_bytes() for p in self.paths.workspace.rglob('*') if p.is_file()}
        self.assertEqual(before, {p: after[p] for p in before})
        self.assertLessEqual(set(after) - set(before), {str(self.paths.root / 'content.lock')})


if __name__ == '__main__':
    unittest.main()
