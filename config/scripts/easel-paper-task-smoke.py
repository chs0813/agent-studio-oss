"""Full original paper task resources and read-only workspace/Profile preparation."""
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


class PaperTaskTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-paper-task-')
        self.paths = ContentPaths(Path(self.temp.name))

    def tearDown(self):
        self.temp.cleanup()

    def test_full_original_resources_and_both_production_branches(self):
        task = execute(self.paths, {'operation': 'skills.prepare', 'name': 'paper-explainer',
                                   'input': '解读inputs/paper.pdf，图文及横版16:9视频。'})
        original = MODULES / 'vendor/skills/paper-explainer/SKILL.md'
        self.assertIn(original.read_text(), task['prompt'])
        self.assertEqual(task['skillSha256'], 'sha256:' + digest(original))
        self.assertEqual(len(task['references']), 22)
        for ref in task['references']:
            if ref['filename'].startswith('modules/'):
                p = MODULES / ref['filename'].removeprefix('modules/')
            elif ref['filename'].startswith('skills/shared/'):
                p = MODULES / 'vendor/shared' / ref['filename'].removeprefix('skills/shared/')
            elif ref['filename'].startswith('skills/'):
                p = MODULES / 'vendor' / ref['filename']
            else:
                p = original.parent / ref['filename']
            self.assertEqual(ref['sha256'], 'sha256:' + digest(p))
            self.assertIn(p.read_text(), task['prompt'])
        for value in ['paper_ingest.py', 'paper_slide_font.py', 'asset-library.json',
                      'slide-plan.json', 'article.md', 'final.mp4', 'MINERU_API_TOKEN',
                      'image_motion', 'static', '不覆盖', '画幅', '不上传', '不发布']:
            self.assertIn(value, task['prompt'])
        self.assertFalse((self.paths.workspace / 'outputs').exists())

    def test_profile_does_not_confirm_video_aspect_or_mutate_files(self):
        from content_profiles import execute as profiles
        profiles(self.paths, {'operation': 'profiles.create', 'name': '科研'})
        profiles(self.paths, {'operation': 'profiles.writeFile', 'name': '科研',
            'filename': 'platforms.md', 'content': '# 渠道\n主平台视频号，建议竖版。'})
        profiles(self.paths, {'operation': 'profiles.select', 'name': '科研'})
        before = {str(p): p.read_bytes() for p in self.paths.workspace.rglob('*') if p.is_file()}
        fields = {'operation': 'skills.prepare', 'name': 'paper-explainer', 'input': '解读本地论文'}
        task = execute(self.paths, fields)
        self.assertEqual(task['profile'], '科研')
        self.assertIn('主平台视频号', task['prompt'])
        self.assertIn('等待用户确认', task['prompt'])
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.paths.workspace)], input=json.dumps(fields),
            text=True, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout)['value'], task)
        after = {str(p): p.read_bytes() for p in self.paths.workspace.rglob('*') if p.is_file()}
        self.assertEqual(before, {p: after[p] for p in before})
        self.assertLessEqual(set(after)-set(before), {str(self.paths.root/'content.lock')})


if __name__ == '__main__':
    unittest.main()
