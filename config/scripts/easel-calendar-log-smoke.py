"""Original calendar merge/lunar conversion and numeric publish log consumer checks."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


class CalendarLogTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='studio-calendar-log-')
        self.workspace = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def call(self, operation, **fields):
        result = subprocess.run([sys.executable, '-S', str(MODULES / 'content_bridge.py'),
                                 '--workspace', str(self.workspace), '--request',
                                 json.dumps({'operation': operation, **fields})],
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)['value']

    def test_seed_and_event_import_share_schedule_and_are_idempotent(self):
        draft = self.call('schedule.create', title='摄影准备', date='2026-11-01', status='draft')
        first = self.call('schedule.seedHolidays', year=2026)
        self.assertGreater(first['result']['added'], 0)
        self.assertFalse(first['result'].get('lunar_skipped'))
        file = self.workspace / 'outputs/_schedule.json'
        rows = json.loads(file.read_text())
        self.assertTrue(any(row['title'] == '中秋节' for row in rows))
        self.assertEqual(next(row for row in rows if row['id'] == draft['entry']['id']), draft['entry'])
        raw = file.read_bytes()
        second = self.call('schedule.seedHolidays', year=2026)
        self.assertEqual(second['result']['added'], 0)
        self.assertEqual(raw, file.read_bytes())
        events = [{'title': '隔离课程筹备日', 'date': '2026-11-02', 'note': '测试业务事实，不是公开活动'}]
        self.assertEqual(self.call('schedule.importEvents', events=events)['result']['added'], 1)
        self.assertEqual(self.call('schedule.importEvents', events=events)['result']['added'], 0)
        self.assertTrue(all(row.get('status') != 'published' for row in json.loads(file.read_text())))

    def test_original_record_query_stat_and_numeric_analysis_consumer(self):
        for platform, title, likes in [('小红书', '摄影回顾', 4), ('微博', '课程说明', 2)]:
            result = self.call('publish-log.record', platform=platform, title=title, likes=likes,
                               published_at='2026-10-01T10:00:00+08:00', profile='摄影',
                               sourceDescription='协议测试中的显式合成历史，不是实际对外发布')
            self.assertIsInstance(result['result']['id'], int)
        query = self.call('publish-log.query', platform='小红书', keyword='摄影', profile='摄影')
        self.assertEqual(query['result']['count'], 1)
        stat = self.call('publish-log.stat', by='platform')
        self.assertEqual(stat['result']['total'], 2)
        self.assertEqual(stat['result']['metric_totals']['likes'], 6)
        self.assertTrue(stat['result']['warning'])
        sys.path.insert(0, str(MODULES))
        from content_publish_analysis import validate_events
        validate_events(json.loads((self.workspace / 'outputs/_analytics/publish-log.json').read_text())['entries'])
        for identifier in [True, -1, 1.5, 9007199254740992]:
            with self.assertRaisesRegex(ValueError, 'positive safe integer'):
                validate_events([{'id': identifier}])
        self.assertFalse((self.workspace / 'outputs/_schedule.json').exists())

    def test_corrupt_publish_history_is_not_replaced(self):
        file = self.workspace / 'outputs/_analytics/publish-log.json'
        file.parent.mkdir(parents=True)
        file.write_text('{broken history')
        result = subprocess.run([sys.executable, '-S', str(MODULES / 'content_bridge.py'),
                                 '--workspace', str(self.workspace), '--request', json.dumps({
                                     'operation': 'publish-log.record', 'platform': '小红书', 'title': 'x',
                                     'sourceDescription': '测试输入'})], text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(file.read_text(), '{broken history')

    def test_legacy_owner_and_identifiers_are_preserved(self):
        file = self.workspace / 'outputs/publish-log.json'
        file.parent.mkdir(parents=True)
        file.write_text(json.dumps({'version': '1.0', 'legacy_note': 'preserve', 'entries': [
            {'id': 4, 'title': '旧摄影', 'platform': '小红书', 'published_at': '2026-10-01', 'initial_metrics': {}}
        ]}))
        raw = file.read_bytes()
        self.assertEqual(self.call('publish-log.query')['result']['count'], 1)
        self.assertEqual(file.read_bytes(), raw)
        result = self.call('publish-log.record', platform='微博', title='旧资料补记', sourceDescription='合成测试资料')
        self.assertEqual(result['result']['id'], 5)
        self.assertEqual(result['datasetPath'], 'outputs/publish-log.json')
        self.assertFalse((self.workspace / 'outputs/_analytics/publish-log.json').exists())
        data = json.loads(file.read_text())
        self.assertEqual(data['legacy_note'], 'preserve')
        self.assertEqual(data['entries'][0]['id'], 4)
        data['entries'][0]['id'] = 'old#4'
        file.write_text(json.dumps(data))
        raw = file.read_bytes()
        self.assertEqual(self.call('publish-log.query')['result']['count'], 2)
        result = subprocess.run([sys.executable, '-S', str(MODULES / 'content_bridge.py'),
                                 '--workspace', str(self.workspace), '--request', json.dumps({
                                     'operation': 'publish-log.record', 'platform': '微博', 'title': 'x',
                                     'sourceDescription': '测试'})], text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('legacy string IDs remain readable', result.stderr)
        self.assertEqual(file.read_bytes(), raw)

    def test_invalid_event_batch_and_atomic_failure_keep_existing_history(self):
        self.call('schedule.create', title='已有草稿', date='2026-11-02')
        file = self.workspace / 'outputs/_schedule.json'
        raw = file.read_bytes()
        sys.path.insert(0, str(MODULES))
        from content_bridge import execute
        from unittest.mock import patch
        with self.assertRaisesRegex(ValueError, 'valid original event fields'):
            execute(self.workspace, {'operation': 'schedule.importEvents', 'events': [
                {'title': 'valid', 'date': '2026-11-02'}, {'title': 'invalid', 'date': '2026-02-30'}]})
        self.assertEqual(file.read_bytes(), raw)
        self.call('publish-log.record', platform='微博', title='历史', sourceDescription='合成测试历史')
        log = self.workspace / 'outputs/_analytics/publish-log.json'
        before = log.read_bytes()
        with patch('content_publish_log.atomic_json', side_effect=OSError('simulated write failure')):
            with self.assertRaisesRegex(OSError, 'simulated write failure'):
                execute(self.workspace, {'operation': 'publish-log.record', 'platform': '微博', 'title': 'next', 'sourceDescription': '合成测试历史'})
        self.assertEqual(log.read_bytes(), before)

    def test_original_context_gap_threshold_changes_only_read_summary(self):
        sys.path.insert(0, str(MODULES))
        from vendor import calendar_ops
        from datetime import timedelta
        ago = (calendar_ops._today().date() - timedelta(days=10)).isoformat()
        self.call('schedule.create', title='合成历史', date=ago, platform='微博', status='published',
                  url='https://example.invalid/test-history', note='仅协议测试，不是实际发布')
        file = self.workspace / 'outputs/_schedule.json'
        raw = file.read_bytes()
        low = self.call('schedule.context', days=30, gap=5)['summary']['suggestions']
        high = self.call('schedule.context', days=30, gap=20)['summary']['suggestions']
        self.assertTrue(any('10 天未发' in item for item in low))
        self.assertFalse(any('10 天未发' in item for item in high))
        self.assertEqual(file.read_bytes(), raw)

    def test_text_values_cannot_become_cli_switches(self):
        result = self.call('publish-log.record', platform='微博', title='--data=outside',
                           notes='-摄影', sourceDescription='显式合成历史，不是实际发布')
        self.assertEqual(result['result']['entry']['title'], '--data=outside')
        query = self.call('publish-log.query', keyword='--data=outside')
        self.assertEqual(query['result']['count'], 1)
        self.assertFalse((self.workspace / 'outside').exists())


if __name__ == '__main__':
    unittest.main()
