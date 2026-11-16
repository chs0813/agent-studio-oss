"""Exercise pristine record-card CLI outputs, revisions and topic containment without a model."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / ('resources/plugins/launch/agent-studio.easel/'
    'modules/vendor/skills/skill-record-card/scripts/card.py')


class RecordCardSmoke(unittest.TestCase):
    def test_original_cli_create_revise_show_and_selftest(self):
        with tempfile.TemporaryDirectory(prefix='easel-record-card-') as directory:
            workspace = Path(directory).resolve()
            environment = {**os.environ, 'EASEL_ROOT': directory, 'PYTHONDONTWRITEBYTECODE': '1'}

            def call(*args, ok=True):
                result = subprocess.run([sys.executable, '-S', str(SCRIPT), *args],
                                        cwd=workspace, env=environment,
                                        capture_output=True, text=True, timeout=20)
                if ok:
                    self.assertEqual(result.returncode, 0, result.stderr)
                else:
                    self.assertNotEqual(result.returncode, 0)
                return result.stdout

            self.assertIn('selftest: OK', call('selftest'))
            bridge = SCRIPT.parents[4] / 'content_bridge.py'
            prepared = subprocess.run([sys.executable, '-S', str(bridge), '--workspace', str(workspace)],
                                      input=json.dumps({'operation': 'skills.prepare',
                                        'name': 'skill-record-card', 'input': '使用已确认的验收夹具字段制作记录卡'}),
                                      capture_output=True, text=True, env=environment, timeout=20)
            self.assertEqual(prepared.returncode, 0, prepared.stderr)
            prompt = json.loads(prepared.stdout)['value']['prompt']
            self.assertIn(str(SCRIPT), prompt)
            self.assertIn(str(workspace), prompt)
            self.assertIn('EASEL_ROOT', prompt)
            self.assertNotIn('def cmd_new(', prompt)
            created = json.loads(call('new', '--topic', '验收记录', '--title', '中断续跑验收',
                                     '--did', '已验证真实镜头检查点复用', '--point', '只复用已核验产物',
                                     '--mechanism', '校验输入和工具身份', '--method', '中断第二镜头后重试',
                                     '--scope-use', '本地合成', '--scope-nouse', '未核验的素材',
                                     '--quote', '验收夹具确认稿', '--date', '2026-10-31'))
            path = Path(created['path'])
            self.assertTrue(path.is_relative_to(workspace / 'outputs/验收记录/assets/cards'))
            original = path.read_bytes()
            self.assertIn('已验证真实镜头检查点复用', original.decode())
            revised = json.loads(call('revise', '--topic', '验收记录', '--card', created['card'],
                                     '--change', '补充范围', '--scope-use', '本地合成与重复执行检查',
                                     '--date', '2026-10-31'))
            self.assertEqual(revised['version'], 2)
            self.assertIn(original.split(b'\n---\n\n', 1)[1], path.read_bytes())
            self.assertIn('本地合成', call('show', '--topic', '验收记录', '--card', created['card']))
            self.assertIn(created['card'], call('list', '--topic', '验收记录'))
            call('new', '--topic', '../escape', '--title', 'x', '--did', 'x', ok=False)


if __name__ == '__main__':
    unittest.main()
