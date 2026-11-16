"""Real public CLI, original selection, truthful partial receipts and new-process recovery."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

BRIDGE = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'


class BatchReceipts(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / 'inputs').mkdir()

    def call(self, request, root=None):
        result = subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(root or self.root)],
                                input=json.dumps(request), text=True, capture_output=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)['value']

    def request(self, **extra):
        return {'operation': 'batch.run', 'mode': 'run', 'media': 'image', 'action': 'resize',
                'inputDirectory': 'inputs', 'outputDirectory': 'outputs/resized',
                'parameters': {'width': 80}, **extra}

    def image(self, name):
        Image.new('RGB', (160, 90), 'green').save(self.root / 'inputs' / name)

    def test_preview_does_not_save_a_run_or_output(self):
        self.image('a.png')
        value = self.call(self.request(mode='preview'))
        self.assertEqual(value['inputs'], ['inputs/a.png'])
        self.assertNotIn('recordPath', value)
        self.assertEqual(self.call({'operation': 'production.list'})['total'], 0)
        self.assertFalse((self.root / 'outputs').exists())

    def test_partial_run_survives_fresh_process_and_keeps_workspace_ownership(self):
        (self.root / 'inputs/a.png').write_text('invalid image')
        self.image('b.png')
        source = self.root / 'inputs/b.png'
        original = source.read_bytes()
        value = self.call(self.request())
        self.assertEqual((value['status'], value['succeeded'], value['failed']), ('partial', 1, 1))
        self.assertEqual(value['failures'][0]['inputPath'], 'inputs/a.png')
        artifact = value['artifacts'][0]
        output = self.root / artifact['path']
        self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(output.read_bytes()).hexdigest())
        with Image.open(output) as image:
            self.assertEqual(image.size, (80, 45))
        self.assertEqual(source.read_bytes(), original)
        records = self.call({'operation': 'production.list'})
        self.assertEqual(records['total'], 1)
        restored = self.call({'operation': 'production.get', 'id': records['items'][0]['id']})
        self.assertEqual(restored['record']['value'], value)
        other = self.root / 'other'
        other.mkdir()
        self.assertEqual(self.call({'operation': 'production.list'}, other)['total'], 0)

    def test_all_failed_is_recorded_as_rejected_not_success(self):
        (self.root / 'inputs/a.png').write_text('invalid image')
        value = self.call(self.request())
        self.assertEqual((value['status'], value['succeeded'], value['failed']), ('rejected', 0, 1))
        self.assertEqual(value['artifacts'], [])
        self.assertEqual(self.call({'operation': 'production.list'})['total'], 1)

    def test_original_task_resources_use_shared_tool_and_replaceable_binding(self):
        task = self.call({'operation': 'skills.prepare', 'name': 'batch-process', 'input': '缩放输入图片'})
        self.assertIn('easel_batch', task['prompt'])
        self.assertIn('partial', task['prompt'])
        self.assertTrue(task['references'])
        listed = self.call({'operation': 'media.backends'})
        self.assertEqual(listed['bindings']['batch.run'], 'easel-batch')
        self.assertEqual(self.call({'operation': 'media.bind', 'capability': 'batch.run',
                                   'backend': 'easel-batch'})['bindings']['batch.run'], 'easel-batch')
        self.call({'operation': 'media.unbind', 'capability': 'batch.run'})


if __name__ == '__main__':
    unittest.main()
