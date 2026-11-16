"""Git image filtering must preserve plugin byte hashes under each supported EOL setting."""
import subprocess
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
IMAGE = 'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/clipify/assets/preview.png'


def git_hash(data, *args):
    return subprocess.check_output(['git', 'hash-object', *args, '--stdin'],
                                   cwd=ROOT, input=data).strip()


class GitImageBytes(unittest.TestCase):
    def test_each_prepared_image_suffix_preserves_bytes_without_changing_text_lf(self):
        payload = (ROOT / IMAGE).read_bytes()
        expected = git_hash(payload, '--no-filters')
        for mode in ['true', 'false', 'input']:
            for extension in ['png', 'PNG', 'jpg', 'JPEG', 'gif', 'webp']:
                path = 'resources/plugins/example/assets/reference.' + extension
                with self.subTest(autocrlf=mode, extension=extension):
                    actual = subprocess.check_output(
                        ['git', '-c', 'core.autocrlf=' + mode, 'hash-object', '--path', path, '--stdin'],
                        cwd=ROOT, input=payload).strip()
                    self.assertEqual(actual, expected)
            actual = subprocess.check_output(
                ['git', '-c', 'core.autocrlf=' + mode, 'hash-object', '--path',
                 'resources/plugins/example/reference.md', '--stdin'],
                cwd=ROOT, input=b'original text\r\n').strip()
            self.assertEqual(actual, git_hash(b'original text\n', '--no-filters'))

    def test_actual_index_blob_keeps_the_frozen_png_bytes(self):
        stored = subprocess.check_output(['git', 'show', ':' + IMAGE], cwd=ROOT)
        self.assertEqual(stored, (ROOT / IMAGE).read_bytes())


if __name__ == '__main__':
    unittest.main()
