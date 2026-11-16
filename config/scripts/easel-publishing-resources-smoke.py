"""Publishing preparation resources use existing state owners without publishing."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute

COUNTS = {'skill-bilibili-upload': 2, 'skill-channels-upload': 1,
    'skill-cross-platform-publish': 2, 'skill-douyin-upload': 1, 'skill-kuaishou-upload': 1,
    'skill-livestream': 3, 'skill-my-account': 2, 'skill-publish-notify': 2,
    'skill-publish-scheduler': 2, 'skill-short-link': 2, 'skill-wechat-publisher': 112,
    'skill-xhs-analyzer': 29, 'skill-xhs-comment-reply': 2, 'skill-xhs-publisher': 5,
    'skill-zhihu-answer': 2, 'skill-zhihu-publisher': 1}


class PublishingResources(unittest.TestCase):
    def test_all_original_packages_prepare_with_explicit_execution_boundary(self):
        with tempfile.TemporaryDirectory() as directory:
            for name, count in COUNTS.items():
                with self.subTest(skill=name):
                    task = execute(Path(directory), {'operation': 'skills.prepare', 'name': name,
                        'input': '准备待发布稿、素材清单和排期；不登录，不上传或发布。'})['value']
                    self.assertEqual(len(task['references']), count)
                    self.assertIn('## Studio 发布前准备接线', task['prompt'])
                    self.assertIn('认证身份检查经现有原生插件host账号API', task['prompt'])
                    self.assertIn('岗位模型沿用当前所选Agent的配置和路由', task['prompt'])
                    self.assertIn('字段检查不代表账号授权或真实发布成功', task['prompt'])
                    self.assertIn('不启动原 Easel 常驻', task['prompt'])

    def test_large_theme_and_script_resources_are_read_on_demand(self):
        with tempfile.TemporaryDirectory() as directory:
            task = execute(Path(directory), {'operation': 'skills.prepare',
                'name': 'skill-wechat-publisher', 'input': '准备公众号排版与发布前清单'})['value']
        self.assertIn('原资源路径：', task['prompt'])
        self.assertIn('只按原流程读取当前选中的参考、主题或配置示例', task['prompt'])
        self.assertIn('原图像参考路径：', task['prompt'])

    def test_schedule_check_does_not_mark_a_prepared_item_published(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            item = execute(workspace, {'operation': 'schedule.create', 'title': '发布前流程验收',
                'date': '2026-11-01', 'platform': '小红书', 'note': '账号尚未授权，准备稿件与素材',
                'status': 'idea'})['value']['entry']
            check = execute(workspace, {'operation': 'schedule.check', 'id': item['id']})['value']
            self.assertEqual(check['verdict'], 'ok')
            after = execute(workspace, {'operation': 'schedule.get', 'id': item['id']})['value']['entry']
            self.assertEqual(after['status'], 'idea')
            history = execute(workspace, {'operation': 'schedule.checks'})['value']['items']
            self.assertEqual(len(history), 1)
            log = execute(workspace, {'operation': 'publish-log.query'})['value']
            self.assertIsNone(log['datasetSha256'])


if __name__ == '__main__':
    unittest.main()
