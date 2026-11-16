"""Original image skill resources and workspace adapter instructions, without an Agent."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest

PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / 'resources/plugins/launch/agent-studio.easel/modules'


class ImageTaskSmoke(unittest.TestCase):
    def test_module_references_refuse_escape_symlink_and_changed_hash(self):
        sys.path.insert(0, str(MODULES))
        import content_skill_tasks
        original_root = content_skill_tasks.ROOT
        try:
            with tempfile.TemporaryDirectory(prefix='easel-image-resource-boundary-') as folder:
                base = Path(folder)
                modules = base / 'modules'
                root = modules / 'vendor/skills'
                root.mkdir(parents=True)
                content_skill_tasks.ROOT = root
                outside = base / 'outside.txt'
                outside.write_text('outside sentinel')
                (modules / 'linked.py').symlink_to(outside)
                (modules / 'changed.py').write_text('actual source')
                paths = SimpleNamespace(workspace=base, selected=lambda: None)
                document = {'entry': {'name': 'image-editing', 'sha256': '0' * 64}, 'markdown': 'original skill'}
                for filename, sha in [
                    ('modules/../outside.txt', hashlib.sha256(outside.read_bytes()).hexdigest()),
                    ('modules/linked.py', hashlib.sha256(outside.read_bytes()).hexdigest()),
                    ('modules/changed.py', '0' * 64),
                ]:
                    with self.subTest(filename=filename), self.assertRaises((ValueError, OSError)):
                        content_skill_tasks.prepare(paths, {'input': 'edit an image'}, document,
                                                   [{'filename': filename, 'sha256': sha}])
        finally:
            content_skill_tasks.ROOT = original_root
            sys.path.remove(str(MODULES))

    def test_original_resources_and_public_adapter_are_prepared(self):
        with tempfile.TemporaryDirectory(prefix='easel-image-task-') as workspace:
            result = subprocess.run(
                [sys.executable, str(MODULES / 'content_bridge.py'), '--workspace', workspace],
                input=json.dumps({'operation': 'skills.prepare', 'name': 'image-editing',
                                 'input': '将已有图片补边为1:1并保存新文件。'}),
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            task = json.loads(result.stdout)['value']
            self.assertEqual(task['kind'], 'skill_task')
            expected = {
                'modules/image_ops.py': MODULES / 'image_ops.py',
                'references/platform-sizes.md': MODULES / 'vendor/skills/image-editing/references/platform-sizes.md',
                'EASEL-META.md': MODULES / 'vendor/skills/image-editing/EASEL-META.md',
            }
            self.assertEqual({item['filename'] for item in task['references']}, set(expected))
            for item in task['references']:
                self.assertEqual(item['sha256'], 'sha256:' + hashlib.sha256(expected[item['filename']].read_bytes()).hexdigest())
            self.assertIn('easel_image_edit', task['prompt'])
            self.assertIn('orca factory call', task['prompt'])
            self.assertIn('不直接执行未受限的上游脚本', task['prompt'])
            self.assertIn('Profile', task['prompt'])
            self.assertIn('小红书', task['prompt'])


if __name__ == '__main__':
    unittest.main()
