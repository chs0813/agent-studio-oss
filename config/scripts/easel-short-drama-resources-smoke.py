"""Short-drama preparation keeps original references and reports execution gaps."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from content_paths import ContentPaths
from content_skill_tasks import prepare


class ShortDramaResources(unittest.TestCase):
    def test_original_workflow_resources_and_runtime_boundary(self):
        with tempfile.TemporaryDirectory() as directory:
            result = execute(Path(directory), {'operation': 'skills.prepare', 'name': 'short-drama',
                'input': '准备两集中文竖屏短剧，先输出剧集圣经和分镜，不发布。'})['value']
        self.assertEqual(result['kind'], 'skill_task')
        self.assertEqual(len(result['references']), 15)
        for name in ['series-bible-schema.md', 'character-consistency.md', 'native-audio-workflow.md',
                     'drama-review-rubric.md', 'scripts/drama_ops.py', 'scripts/dubbing.py']:
            self.assertTrue(any(item['filename'].endswith(name) for item in result['references']))
        self.assertIn('## 短剧共享接线与当前验收边界', result['prompt'])
        self.assertIn('整剧生成与原生对白审计尚未完成共享适配', result['prompt'])
        self.assertIn('不启动独立 Easel', result['prompt'])

    def test_modified_original_resource_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            (root / 'short-drama').mkdir()
            (root / 'short-drama/reference.md').write_text('modified', encoding='utf-8')
            with patch('content_skill_tasks.ROOT', root):
                with self.assertRaisesRegex(ValueError, 'resource hash mismatch'):
                    prepare(ContentPaths(root), {'input': 'prepare'},
                            {'entry': {'name': 'short-drama'}, 'markdown': 'original'},
                            [{'filename': 'reference.md', 'sha256': '0' * 64}])

    def test_empty_input_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, 'Provide skill input'):
                execute(Path(directory), {'operation': 'skills.prepare', 'name': 'short-drama', 'input': ''})


if __name__ == '__main__':
    unittest.main()
