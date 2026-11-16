"""Original video-to-article instructions reuse existing timed ASR and frame owners."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths, digest
from content_skills import execute


class VideoArticleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-video-article-')
        self.paths = ContentPaths(Path(self.temp.name))

    def tearDown(self):
        self.temp.cleanup()

    def test_original_full_task_and_resource_integrity(self):
        task = execute(self.paths, {'operation': 'skills.prepare', 'name': 'video-to-article',
                                   'input': '将inputs/source.mp4改写为通用图文，配图3张。'})
        original = MODULES / 'vendor/skills/video-to-article/SKILL.md'
        self.assertIn(original.read_text(), task['prompt'])
        self.assertEqual(task['skillSha256'], 'sha256:' + digest(original))
        self.assertEqual(len(task['references']), 2)
        for ref in task['references']:
            p = MODULES / 'vendor/shared' / ref['filename'].removeprefix('skills/shared/')
            self.assertEqual(ref['sha256'], 'sha256:' + digest(p))
            self.assertIn(p.read_text(), task['prompt'])
        for value in ['easel_asr', 'asr.run', 'video.run', 'frame', 'article.md',
                      'transcript.json', 'transcript.txt', 'no_speech', '听不清', '不覆盖']:
            self.assertIn(value, task['prompt'])
        self.assertFalse((self.paths.workspace / 'outputs').exists())

    def test_profile_defaults_do_not_change_original_business_owner(self):
        from content_profiles import execute as profiles
        profiles(self.paths, {'operation': 'profiles.create', 'name': '访谈'})
        profiles(self.paths, {'operation': 'profiles.writeFile', 'name': '访谈',
            'filename': 'platforms.md', 'content': '# 渠道\n主平台公众号，专业温和。'})
        profiles(self.paths, {'operation': 'profiles.select', 'name': '访谈'})
        before = {str(p): p.read_bytes() for p in self.paths.workspace.rglob('*') if p.is_file()}
        fields = {'operation': 'skills.prepare', 'name': 'video-to-article', 'input': '复用讲座视频'}
        task = execute(self.paths, fields)
        self.assertEqual(task['profile'], '访谈')
        self.assertIn('主平台公众号', task['prompt'])
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.paths.workspace)], input=json.dumps(fields),
            text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout)['value'], task)
        after = {str(p): p.read_bytes() for p in self.paths.workspace.rglob('*') if p.is_file()}
        self.assertEqual(before, {p: after[p] for p in before})
        self.assertLessEqual(set(after)-set(before), {str(self.paths.root/'content.lock')})


if __name__ == '__main__':
    unittest.main()
