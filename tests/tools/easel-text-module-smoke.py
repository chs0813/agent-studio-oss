"""Real JSON CLI plus original standalone script; no model/network dependency."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'


class TextSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-text-cli-')
        self.workspace = Path(self.temp.name).resolve()
        self.bridge = MODULES / 'content_bridge.py'

    def tearDown(self):
        self.temp.cleanup()

    def call(self, operation, fail=False, **fields):
        result = subprocess.run([sys.executable, '-S', '-B', str(self.bridge), '--workspace', str(self.workspace)],
            input=json.dumps({'operation': operation, **fields}), text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 2 if fail else 0, result.stderr)
        return result.stderr if fail else json.loads(result.stdout)

    def test_original_mixed_metrics_and_all_physical_lines(self):
        text = '你好 Agent 123！\n最后一行'
        result = self.call('text.count', text=text)
        self.assertEqual(result['value']['stats']['social_count'], 9)
        self.assertEqual(result['value']['stats']['cjk_chars'], 6)
        self.assertEqual(result['value']['stats']['en_words'], 1)
        self.assertEqual(result['value']['stats']['num_groups'], 1)
        self.assertEqual(result['value']['lines'], 2)
        self.assertEqual(result['sourceHashes']['wordcount.py'], hashlib.sha256((MODULES / 'vendor/wordcount.py').read_bytes()).hexdigest())
        standalone = subprocess.run([sys.executable, '-S', str(MODULES / 'vendor/wordcount.py'), 'count', '--json'],
            input=text, text=True, capture_output=True, check=True)
        self.assertEqual(result['value']['stats'], json.loads(standalone.stdout))

    def test_original_rounding_status_exit_codes_and_metrics(self):
        for text, status, code in [('一二三', 'under', 1), ('一二三四五六七八九十', 'ok', 0), ('一' * 11, 'over', 1)]:
            value = self.call('text.check', text=text, target=10)['value']
            self.assertEqual(value['check']['status'], status)
            self.assertEqual(value['exitCode'], code)
            self.assertEqual(value['check']['range'], [10, 10])
            standalone = subprocess.run([sys.executable, '-S', str(MODULES / 'vendor/wordcount.py'),
                'check', '--target', '10', '--json'], input=text, text=True, capture_output=True)
            self.assertEqual(standalone.returncode, code)
            self.assertEqual(json.loads(standalone.stdout), value['check'])
        for metric in ['cjk_chars', 'social_count', 'total_chars', 'no_space_chars']:
            value = self.call('text.check', text='', target=0, metric=metric)['value']
            self.assertTrue(value['check']['pass'])
        self.assertEqual(self.call('text.check', text='一' * 225, target=225, tolerance=0.12)['value']['check']['range'], [198, 252])
        self.assertEqual(self.call('text.check', text='一' * 225, target=225, tolerance=25/225)['value']['check']['range'], [200, 250])

    def test_workspace_file_input_does_not_change_text(self):
        path = self.workspace / 'draft.txt'
        path.write_text('文件正文\n末行', encoding='utf-8')
        before = path.read_bytes()
        value = self.call('text.count', path='draft.txt')['value']
        self.assertEqual(value['lines'], 2)
        self.assertEqual(value['stats']['cjk_chars'], 6)
        self.assertEqual(path.read_bytes(), before)
        for filename in ['../outside.txt', '.easel-studio/news-latest.json', 'missing.txt']:
            self.call('text.count', fail=True, path=filename)
        (self.workspace / 'oversized.txt').write_bytes(b'x' * (2 * 1024 * 1024 + 1))
        self.assertIn('2 MiB', self.call('text.count', fail=True, path='oversized.txt'))

    def test_invalid_input_cannot_be_misread_as_a_pass(self):
        for fields in [{}, {'text':'x','path':'draft.txt'}, {'text':'x' * 100001}, {'text':1}]:
            self.call('text.count', fail=True, **fields)
        for fields in [{'target':True}, {'target':-1}, {'target':2.5}, {'target':10,'tolerance':-1},
                       {'target':10,'tolerance':float('nan')}, {'target':10,'metric':'en_words'}]:
            self.call('text.check', text='text', fail=True, **fields)

    def test_original_two_skills_full_references_and_usable_count_instructions(self):
        for name, expected in [('text-condenser', 0), ('post-formatter', 3)]:
            document = self.call('skills.get', name=name)['value']
            self.assertTrue(document['entry']['taskReady'])
            task = self.call('skills.prepare', name=name, input='处理这个原文，保留课程事实。')['value']
            self.assertIn(document['markdown'], task['prompt'])
            self.assertEqual(len(task['references']), expected)
            self.assertIn('value.exitCode', task['prompt'])
            self.assertIn('orca factory call', task['prompt'])
            for ref in task['references']:
                filename = ref['filename']
                path = MODULES / 'vendor/shared' / filename.removeprefix('skills/shared/') if filename.startswith('skills/shared/') else MODULES / 'vendor/skills' / name / filename
                self.assertIn(path.read_text(), task['prompt'])
                self.assertEqual(ref['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
        denoise = self.call('skills.prepare', name='audio-denoise', input='音频降噪')['value']
        self.assertIn('audio.denoise', denoise['prompt'])

    def test_changed_shared_framework_reference_is_rejected(self):
        private = self.workspace / 'private-modules'
        shutil.copytree(MODULES, private, ignore=shutil.ignore_patterns('__pycache__'))
        self.bridge = private / 'content_bridge.py'
        (private / 'vendor/shared/references/copy-frameworks.md').write_text('changed', encoding='utf-8')
        error = self.call('skills.prepare', name='post-formatter', input='PAS帖子', fail=True)
        self.assertIn('resource hash mismatch', error)


if __name__ == '__main__':
    unittest.main()
