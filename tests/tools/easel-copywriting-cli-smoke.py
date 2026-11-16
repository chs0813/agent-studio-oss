"""Original marketing task references, selected profile and real wordcount acceptance."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / 'resources/plugins/launch/agent-studio.easel/modules'
REFERENCES = [
    'EASEL-META.md', 'references/copy-frameworks.md',
    'references/natural-transitions.md', 'references/writing-style-rules.md',
    'skills/shared/references/copy-frameworks.md',
    'skills/shared/references/hook-title-formulas.md',
    'skills/text-polisher/references/phrases-to-remove.md',
    'skills/text-polisher/references/structures-to-avoid.md',
    'skills/text-polisher/references/zh-ai-markers.md',
]


class CopywritingSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-copywriting-')
        self.workspace = Path(self.temporary.name) / 'workspace'
        self.workspace.mkdir()

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request, code=0, modules=MODULES):
        result = subprocess.run(
            [sys.executable, '-S', str(modules / 'content_bridge.py'),
             '--workspace', str(self.workspace)],
            input=json.dumps(request), text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, code, result.stderr)
        return json.loads(result.stdout)['value'] if code == 0 else result.stderr

    def test_original_resources_and_selected_profile_reach_the_task(self):
        self.assertTrue(self.call({'operation': 'skills.get', 'name': 'copywriting'})['entry']['taskReady'])
        self.call({'operation': 'profiles.create', 'name': '文案验收'})
        context = {'identity.md': '品牌：课程实验室', 'style.md': '短句，具体事实，避免夸张',
                   'audience.md': '有基础的成人读者', 'preferences.md': '不虚构销量与评价'}
        for filename, content in context.items():
            self.call({'operation': 'profiles.writeFile', 'name': '文案验收',
                       'filename': filename, 'content': content})
        self.call({'operation': 'profiles.select', 'name': '文案验收'})
        task = self.call({'operation': 'skills.prepare', 'name': 'copywriting',
                          'input': '信息流广告，299元，四节课程，目标咨询'})
        self.assertEqual(task['profile'], '文案验收')
        self.assertEqual({r['filename'] for r in task['references']}, set(REFERENCES))
        for content in context.values():
            self.assertIn(content, task['prompt'])
        for ref in task['references']:
            name = ref['filename']
            if name.startswith('skills/shared/'):
                path = MODULES / 'vendor/shared' / name.removeprefix('skills/shared/')
            elif name.startswith('skills/'):
                path = MODULES / 'vendor' / name
            else:
                path = MODULES / 'vendor/skills/copywriting' / name
            self.assertIn(path.read_text(), task['prompt'])
            self.assertEqual(ref['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertIn('"operation":"text.count"', task['prompt'])
        # Every bundled skill now ships its task resources.
        self.assertTrue(self.call({'operation': 'skills.get', 'name': 'audio-denoise'})['entry']['taskReady'])

    def test_blank_input_and_resource_corruption_are_rejected(self):
        self.call({'operation': 'skills.prepare', 'name': 'copywriting', 'input': ' '}, code=2)
        modules = Path(self.temporary.name) / 'modules'
        shutil.copytree(MODULES, modules)
        for relative in ['vendor/skills/copywriting/references/copy-frameworks.md',
                         'vendor/skills/text-polisher/references/phrases-to-remove.md']:
            path = modules / relative
            original = path.read_bytes()
            path.write_text('incorrect replacement')
            error = self.call({'operation': 'skills.prepare', 'name': 'copywriting',
                               'input': '广告正文'}, code=2, modules=modules)
            self.assertIn('resource hash mismatch', error)
            path.write_bytes(original)
        outside = modules / 'vendor/outside.txt'
        outside.write_text('outside skill root')
        manifest = modules / 'vendor/skills/task-resources.json'
        tasks = json.loads(manifest.read_text())
        tasks['copywriting'] = [{'filename': 'skills/../outside.txt',
                                'sha256': hashlib.sha256(outside.read_bytes()).hexdigest()}]
        manifest.write_text(json.dumps(tasks))
        self.call({'operation': 'skills.prepare', 'name': 'copywriting',
                   'input': '广告正文'}, code=2, modules=modules)

    def test_original_count_checks_actual_workspace_body_without_changing_it(self):
        text = '课程每周二20:00开课，每节90分钟，共4节，售价299元。'
        path = self.workspace / 'copy.txt'
        path.write_text(text)
        before = path.read_bytes()
        counted = self.call({'operation': 'text.count', 'path': 'copy.txt'})
        checked = self.call({'operation': 'text.check', 'path': 'copy.txt',
                             'target': counted['stats']['social_count'], 'tolerance': 0})
        self.assertTrue(checked['check']['pass'])
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse(self.call({'operation': 'text.check', 'path': 'copy.txt',
                                   'target': 1, 'tolerance': 0})['check']['pass'])


if __name__ == '__main__':
    unittest.main()
