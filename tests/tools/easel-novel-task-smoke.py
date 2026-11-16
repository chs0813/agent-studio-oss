"""Original novel resources and deterministic file semantics; no model generation claim."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
SCRIPT = MODULES / 'vendor/skills/novel-writer/scripts/novel_ops.py'


class NovelTaskSmoke(unittest.TestCase):
    def test_original_task_contains_references_scripts_and_bound_workspace(self):
        with tempfile.TemporaryDirectory(prefix='easel-novel-task-') as name:
            response = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'),
                                       '--workspace', name], input=json.dumps({
                                           'operation': 'skills.prepare', 'name': 'novel-writer',
                                           'input': '隔离小说验收，先建书籍设定再续写第二章。'}),
                                      text=True, capture_output=True, timeout=20)
            self.assertEqual(response.returncode, 0, response.stderr)
            result = json.loads(response.stdout)['value']
            self.assertEqual(len(result['references']), 7)
            for ref in result['references']:
                path = (MODULES / ref['filename']
                        if ref['filename'].startswith('vendor/')
                        else MODULES / 'vendor/skills/novel-writer' / ref['filename'])
                self.assertEqual(ref['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
                self.assertIn(path.read_text(), result['prompt'])
            self.assertIn(str(Path(name).resolve()), result['prompt'])
            self.assertIn(str(SCRIPT), result['prompt'])
            self.assertIn(str(MODULES / 'vendor/wordcount.py'), result['prompt'])
            self.assertIn('text.count/text.check', result['prompt'])
            self.assertIn('不覆盖', result['prompt'])

    def test_original_scaffold_preserves_and_record_upserts_the_same_chapter(self):
        with tempfile.TemporaryDirectory(prefix='easel-novel-files-') as name:
            def run(*args):
                result = subprocess.run([sys.executable, '-B', str(SCRIPT), *args],
                                        cwd=name, text=True, capture_output=True, timeout=15)
                self.assertEqual(result.returncode, 0, result.stderr)
                return result.stdout
            run('scaffold', '--book', 'QA')
            book = Path(name) / 'outputs/QA'
            world = book / 'bible/world.md'
            world.write_text('User-owned canon')
            run('scaffold', '--book', 'QA')
            self.assertEqual(world.read_text(), 'User-owned canon')
            for status in ['draft', 'done']:
                run('record', '--book', 'QA', '--chapter', '1', '--title', 'QA chapter',
                    '--words', '99', '--status', status, '--when', '2026-10-11')
            progress = json.loads((book / 'state/progress.json').read_text())
            self.assertEqual(len(progress['chapters']), 1)
            self.assertEqual(progress['chapters'][0]['status'], 'done')
            self.assertEqual(progress['chapters'][0]['updated'], '2026-10-11')
            self.assertIn('99', run('show', '--book', 'QA'))
            chapter = book / 'chapters/001.md'
            chapter.write_text('总而言之，总而言之，总而言之。')
            check = json.loads(run('slopcheck', '-f', str(chapter), '--json'))
            self.assertTrue(check['hits'])

    def test_original_wordcount_checks_the_actual_chapter_file(self):
        with tempfile.TemporaryDirectory(prefix='easel-novel-count-') as name:
            chapter = Path(name) / '001.md'
            chapter.write_text('黎明。')
            script = MODULES / 'vendor/wordcount.py'
            count = subprocess.run([sys.executable, '-B', str(script), 'count', '-f', str(chapter),
                                    '--json'], text=True, capture_output=True, timeout=15)
            self.assertEqual(count.returncode, 0, count.stderr)
            stats = json.loads(count.stdout)
            self.assertEqual(stats['cjk_chars'], 2)
            response = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'),
                                       '--workspace', name], input=json.dumps({
                                           'operation': 'text.count', 'path': '001.md'}),
                                      text=True, capture_output=True, timeout=15)
            self.assertEqual(response.returncode, 0, response.stderr)
            self.assertEqual(json.loads(response.stdout)['value']['stats'], stats)
            checked = subprocess.run([sys.executable, '-B', str(script), 'check', '-f', str(chapter),
                                      '--target', str(stats['social_count']), '--json'],
                                     text=True, capture_output=True, timeout=15)
            self.assertEqual(checked.returncode, 0, checked.stderr)
            self.assertTrue(json.loads(checked.stdout)['pass'])


if __name__ == '__main__':
    unittest.main()
