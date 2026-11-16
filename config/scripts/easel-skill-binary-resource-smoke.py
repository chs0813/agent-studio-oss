"""Original frozen binary references are paths, never UTF-8 prompt payloads."""
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
import content_skill_tasks
from content_paths import ContentPaths


class BinaryResource(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name).resolve()
        self.resources = self.root / 'skills/clipify'
        self.resources.mkdir(parents=True)
        self.document = {'entry': {'name': 'clipify', 'sha256': 'sha256:' + 'a' * 64},
                         'markdown': 'Original verified workflow instructions'}

    def tearDown(self):
        self.temporary.cleanup()

    def prepare(self, filenames):
        references = [{'filename': n, 'sha256': hashlib.sha256(
            (self.resources / n).read_bytes()).hexdigest()} for n in filenames]
        with patch.object(content_skill_tasks, 'ROOT', self.resources.parent):
            return content_skill_tasks.prepare(ContentPaths(self.root), {'input': 'Prepare only'},
                                               self.document, references)

    def test_binary_preview_is_preserved_as_a_verified_readable_path(self):
        image = self.resources / 'preview.png'
        image.write_bytes(b'\x89PNG\r\n\x1a\n\xff\xfe binary pixel fixture')
        before = image.read_bytes()
        result = self.prepare(['preview.png'])
        self.assertIn(str(image), result['prompt'])
        self.assertIn('图像', result['prompt'])
        self.assertNotIn('binary pixel fixture', result['prompt'])
        self.assertEqual(image.read_bytes(), before)
        self.assertEqual(result['references'][0]['sha256'],
                         'sha256:' + hashlib.sha256(before).hexdigest())

    def test_text_reference_keeps_original_inline_body(self):
        (self.resources / 'reference.md').write_text('Original exact text resource')
        self.assertIn('Original exact text resource', self.prepare(['reference.md'])['prompt'])

    def test_hash_mismatch_stops_before_any_binary_reference_is_delivered(self):
        image = self.resources / 'preview.png'
        image.write_bytes(b'\x89PNG\xff')
        with patch.object(content_skill_tasks, 'ROOT', self.resources.parent):
            with self.assertRaisesRegex(ValueError, 'hash mismatch'):
                content_skill_tasks.prepare(ContentPaths(self.root), {'input': 'Prepare only'},
                    self.document, [{'filename': 'preview.png', 'sha256': '0' * 64}])


if __name__ == '__main__':
    unittest.main()
