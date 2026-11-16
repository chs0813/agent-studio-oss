"""Validate segmentation boundaries and original task resources without downloading models."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from content_paths import ContentPaths
from content_remove_background import prepare
from PIL import Image


class RemoveBackground(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.workspace = Path(self.temporary.name)
        self.paths = ContentPaths(self.workspace)
        Image.new('RGB', (16, 16), 'red').save(self.workspace / 'source.png')
        self.request = {'operation': 'image.remove-bg', 'mode': 'remove',
                        'inputPath': 'source.png', 'outputPath': 'outputs/new.png'}

    def test_original_task_is_hash_checked_and_uses_the_shared_owner(self):
        task = execute(self.workspace, {'operation': 'skills.prepare', 'name': 'remove-bg',
                                       'input': '将source.png抠成透明图，保留原图'})['value']
        original = MODULES / 'vendor/shared/scripts/remove_bg.py'
        self.assertIn({'filename': 'skills/shared/scripts/remove_bg.py',
                       'sha256': 'sha256:' + hashlib.sha256(original.read_bytes()).hexdigest()},
                      task['references'])
        self.assertIn(original.read_text(), task['prompt'])
        for marker in ['easel_remove_background', 'image.remove-bg', '内存压力', 'u2netp',
                       '不覆盖', 'production.get']:
            self.assertIn(marker, task['prompt'])

    def test_accepts_original_models_and_normalizes_documented_color(self):
        for model in ['u2net', 'u2netp', 'u2net_human_seg', 'isnet-general-use', 'silueta']:
            self.assertEqual(prepare(self.paths, {'mode': 'check', 'model': model}), (model, None))
        model, fields = prepare(self.paths, {**self.request,
                                            'background': {'kind': 'color', 'color': '0xffffff'}})
        self.assertEqual(model, 'u2net')
        self.assertEqual(fields[4], '#ffffff')
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_rejects_unknown_fields_and_malformed_arguments_before_loading_a_model(self):
        invalid = [{'mode': []}, {'model': {}}, {'alphaMatting': 'false'}, {'agent': 'another'},
                   {'model': 'https://example.com/model.onnx'},
                   {'background': {'kind': 'color', 'color': 'white', 'imagePath': 'source.png'}},
                   {'background': {'kind': 'image', 'imagePath': '../outside.png'}},
                   {'background': {'kind': 'color', 'color': 'not-a-color'}},
                   {'outputPath': 'new.png'}, {'outputPath': '../new.png'},
                   {'inputPath': '../source.png'}, {'outputPath': 'outputs/new.pdf'},
                   {'inputPath': str(self.workspace / 'source.png')}]
        for fields in invalid:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                prepare(self.paths, {**self.request, **fields})
        with self.assertRaises(ValueError):
            prepare(self.paths, {'mode': 'check', 'background': {'kind': 'transparent'}})
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_existing_output_and_symlink_escape_cannot_replace_files(self):
        outputs = self.workspace / 'outputs'
        outputs.mkdir()
        original = (self.workspace / 'source.png').read_bytes()
        (outputs / 'new.png').write_bytes(original)
        with self.assertRaisesRegex(ValueError, 'already exists'):
            prepare(self.paths, self.request)
        with tempfile.TemporaryDirectory() as outside:
            (outputs / 'escape').symlink_to(outside, target_is_directory=True)
            with self.assertRaises(ValueError):
                prepare(self.paths, {**self.request, 'outputPath': 'outputs/escape/image.png'})
        self.assertEqual((outputs / 'new.png').read_bytes(), original)
        self.assertEqual((self.workspace / 'source.png').read_bytes(), original)


if __name__ == '__main__':
    unittest.main()
