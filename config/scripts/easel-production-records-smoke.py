"""Domain receipts must survive a new process and remain workspace scoped."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BRIDGE = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'


class ProductionReceipts(unittest.TestCase):
    def call(self, workspace, request):
        result = subprocess.run([sys.executable, str(BRIDGE), '--workspace', str(workspace)],
                                input=json.dumps(request), text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)['value']

    def test_music_default_does_not_select_the_retired_free_model(self):
        with tempfile.TemporaryDirectory() as root:
            value = self.call(Path(root), {'operation': 'music.run', 'mode': 'check',
                                          'provider': 'minimax'})
            self.assertEqual(value['model'], 'music-3.0')
            self.assertFalse(value['accessVerified'])
            self.assertEqual(value['artifacts'], [])

    def test_music_task_honors_the_users_direct_service_instruction(self):
        with tempfile.TemporaryDirectory() as root:
            value = self.call(Path(root), {'operation': 'skills.prepare', 'name': 'ai-music',
                                          'input': '准备原始纯音乐，不要伪造产物'})
            wiring = value['prompt'].split('## 音乐生成共享模块接线', 1)[1].split('## 用户输入', 1)[0]
            self.assertNotIn('Agent Gateway', wiring)
            self.assertIn('直连', wiring)

    def test_common_generation_strategy_and_publication_preparation_use_original_resources(self):
        for name, marker in [('ai-video-gen', 'easel_ai_video'),
                             ('ai-image-gen', 'easel_ai_image'),
                             ('video-strategy', 'easel_ai_video'),
                             ('skill-publish-checklist', '不对外发布'),
                             ('skill-quality-gate', '不对外发布'),
                             ('skill-risk-scanner', '不对外发布')]:
            with self.subTest(skill=name), tempfile.TemporaryDirectory() as root:
                value = self.call(Path(root), {'operation': 'skills.prepare',
                                              'name': name, 'input': '核对当前产物并准备下一步'})
                self.assertIn(marker, value['prompt'])
                self.assertGreater(len(value['references']), 0)
                self.assertTrue(all(item['sha256'].startswith('sha256:') for item in value['references']))

    def test_topic_video_prepares_original_dependencies_and_current_module_wiring(self):
        with tempfile.TemporaryDirectory() as root:
            value = self.call(Path(root), {'operation': 'skills.prepare',
                                          'name': 'auto-short-video',
                                          'input': '早晨深度工作，1280x720横版，20秒，图卡配音字幕，无BGM'})
            self.assertEqual(value['kind'], 'skill_task')
            self.assertIn('skills/video-script/SKILL.md', value['prompt'])
            self.assertIn('skills/tts-voiceover/SKILL.md', value['prompt'])
            self.assertIn('skills/card-design/SKILL.md', value['prompt'])
            self.assertIn('shortvideo.run', value['prompt'])
            self.assertIn('不对外发布', value['prompt'])
            self.assertIn('已确认画幅', value['prompt'])

    def test_restart_isolation_and_untrusted_record_id(self):
        with tempfile.TemporaryDirectory() as root:
            owner = Path(root) / 'owner'
            other = Path(root) / 'other'
            owner.mkdir()
            other.mkdir()
            value = self.call(owner, {'operation': 'script.run', 'mode': 'prepare',
                                     'targetSeconds': 30, 'keyPoints': '解释一个具体问题'})
            self.assertEqual(value['missingReferences'], [])
            self.assertIn('参考', value['prompt'])
            generic = self.call(owner, {'operation':'skills.prepare','name':'video-script','input':'30秒脚本，要点清楚'})
            self.assertIn('\"operation\":\"text.check\"', generic['prompt'])
            records = self.call(owner, {'operation': 'production.list'})
            self.assertEqual(records['total'], 1)
            record_id = records['items'][0]['id']
            recovered = self.call(owner, {'operation': 'production.get', 'id': record_id})
            self.assertEqual(recovered['record']['value'], value)
            self.assertEqual(self.call(other, {'operation': 'production.list'})['total'], 0)
            result = subprocess.run([sys.executable, str(BRIDGE), '--workspace', str(owner)],
                                    input=json.dumps({'operation': 'production.get', 'id': '../other'}),
                                    text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)


if __name__ == '__main__':
    unittest.main()
