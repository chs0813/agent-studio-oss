"""Original news tasks, shared vendor references and trusted-path/hash boundaries."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel'
sys.path.insert(0, str(ROOT / 'modules'))
from content_bridge import execute
from content_paths import ContentPaths, digest
from content_skill_tasks import prepare

SKILLS = {'skill-rss-aggregator': 1, 'skill-news-intelligence': 3, 'skill-trending-topics': 1,
          'skill-trend-rider': 0, 'skill-ugc-discovery': 0, 'skill-algorithm-updates': 2}


class NewsResources(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='studio-news-tasks-')
        self.workspace = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_six_original_tasks_use_existing_owners_without_fetching_or_publishing(self):
        for name, count in SKILLS.items():
            with self.subTest(skill=name):
                result = execute(self.workspace, {'operation': 'skills.prepare', 'name': name,
                    'input': '依赖接线协议测试，没有真实采集资料或已发布事实'})['value']
                self.assertEqual(result['kind'], 'skill_task')
                self.assertEqual(len(result['references']), count)
                original = ROOT / 'modules/vendor/skills' / name / 'SKILL.md'
                self.assertEqual(result['skillSha256'], 'sha256:' + digest(original))
                for reference in result['references']:
                    self.assertRegex(reference['sha256'], '^sha256:[a-f0-9]{64}$')
                self.assertIn('orca factory call', result['prompt'])
                self.assertIn('news.catalog', result['prompt'])
                self.assertIn('rss.latest', result['prompt'])
                self.assertIn('trends.list', result['prompt'])
                self.assertIn('原目录或配置不证明最新事实', result['prompt'])
        self.assertFalse((self.workspace / 'outputs').exists())
        self.assertFalse((self.workspace / '.easel-studio/news-latest.json').exists())
        self.assertFalse((self.workspace / '.easel-studio/rss-latest.json').exists())

    def test_shared_existing_vendor_reference_is_hashed_and_cannot_escape(self):
        paths = ContentPaths(self.workspace)
        document = execute(self.workspace, {'operation': 'skills.get', 'name': 'skill-news-intelligence'})['value']
        request = {'input': '协议测试'}
        relative = 'vendor/news/fetch_news.py'
        file = ROOT / 'modules/vendor/news/fetch_news.py'
        result = prepare(paths, request, document, [{'filename': relative, 'sha256': digest(file)}])
        self.assertIn('## ' + relative, result['prompt'])
        self.assertEqual(result['references'][0]['sha256'], 'sha256:' + digest(file))
        with self.assertRaisesRegex(ValueError, 'hash mismatch'):
            prepare(paths, request, document, [{'filename': relative, 'sha256': '0' * 64}])
        with self.assertRaises(ValueError):
            prepare(paths, request, document, [{'filename': 'vendor/../content_bridge.py', 'sha256': '0' * 64}])


if __name__ == '__main__':
    unittest.main()
