"""Isolated synthetic callback histories; never contacts a publisher or platform."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute


class PublicationRecordTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='studio-publication-callback-')
        self.workspace = Path(self.temp.name)
        self.calendar = self.workspace / 'outputs/_schedule.json'
        self.log = self.workspace / 'outputs/_analytics/publish-log.json'

    def tearDown(self):
        self.temp.cleanup()

    def call(self, operation, **fields):
        return execute(self.workspace, {'operation': operation, **fields})['value']

    def callback(self, **fields):
        return self.call('schedule.recordPublish', platform='xiaohongshu', title='合成的回调测试',
                         sourceDescription='显式合成的隔离协议夹具；没有实际发布', **fields)['result']

    def test_until_date_includes_whole_day_in_query_and_stat_without_writes(self):
        entries = [
            {'id': 1, 'platform': '小红书', 'title': 'midnight', 'published_at': '2026-10-01T00:00:00+08:00'},
            {'id': 2, 'platform': '小红书', 'title': 'afternoon', 'published_at': '2026-10-01 16:30'},
            {'id': 3, 'platform': '小红书', 'title': 'last microsecond', 'published_at': '2026-10-01T23:59:59.999999'},
            {'id': 4, 'platform': '小红书', 'title': 'next day', 'published_at': '2026-10-02T00:00:00+08:00'},
            {'id': 5, 'platform': '小红书', 'title': 'unparseable', 'published_at': 'unknown'}]
        self.log.parent.mkdir(parents=True)
        self.log.write_text(json.dumps({'version': '1.0', 'fixture': True, 'entries': entries}))
        before = self.log.read_bytes()
        for filters in [{'until': '2026-10-01'}, {'since': '2026-10-01', 'until': '2026-10-01'}]:
            query = self.call('publish-log.query', **filters)['result']
            self.assertEqual(query['count'], 3)
            self.assertEqual({row['id'] for row in query['entries']}, {1, 2, 3})
            self.assertEqual(self.call('publish-log.stat', **filters)['result']['total'], 3)
        self.assertEqual(self.call('publish-log.query', since='2026-10-02')['result']['count'], 1)
        self.assertEqual(self.call('publish-log.query', until='2026-10-01T12:00:00')['result']['count'], 1)
        self.assertEqual(self.call('publish-log.query', since='2026-10-02', until='2026-10-01')['result']['count'], 0)
        self.assertEqual(before, self.log.read_bytes())
        self.assertFalse(self.calendar.exists())

    def test_original_callback_uses_calendar_and_existing_legacy_log(self):
        draft = self.call('schedule.create', title='已有草稿', date='2026-10-15')['entry']
        legacy = self.workspace / 'outputs/publish-log.json'
        old = {'version': '1.0', 'fixture': True, 'entries': [{'id': 7, 'title': '合成历史', 'platform': '微博'}]}
        legacy.write_text(json.dumps(old))
        result = self.callback(url='https://example.invalid/fixture', type='图文', tags='摄影,测试', source='publish-page')
        self.assertTrue(result['ok'])
        self.assertFalse(result['skipped'])
        self.assertEqual(result['entry']['platform'], '小红书')
        self.assertEqual(result['entry']['source'], 'publish-page')
        self.assertEqual(result['entry']['status'], 'published')
        rows = json.loads(self.calendar.read_text())
        self.assertEqual(rows[0], draft)
        self.assertEqual(rows[1], result['entry'])
        self.assertEqual(result['publicationLog']['status'], 'recorded')
        self.assertEqual(result['publicationLog']['receipt']['result']['id'], 8)
        data = json.loads(legacy.read_text())
        self.assertTrue(data['fixture'])
        self.assertEqual(data['entries'][0], old['entries'][0])
        self.assertEqual(data['entries'][1]['skill_source'], 'calendar-auto')
        self.assertIn('没有实际发布', data['entries'][1]['source_description'])
        self.assertFalse(self.log.exists())

    def test_original_opt_out_and_no_log_option(self):
        with patch.dict(os.environ, {'EASEL_CALENDAR_AUTORECORD': '0'}):
            result = self.callback()
        self.assertFalse(result['ok'])
        self.assertTrue(result['skipped'])
        self.assertEqual(result['publicationLog']['status'], 'skipped')
        self.assertFalse(self.calendar.exists())
        self.assertFalse(self.log.exists())
        result = self.callback(forwardLog=False)
        self.assertTrue(result['ok'])
        self.assertEqual(result['publicationLog']['status'], 'skipped')
        self.assertFalse(self.log.exists())

    def test_log_failure_is_explicit_and_does_not_repeat_calendar(self):
        self.log.parent.mkdir(parents=True)
        self.log.write_text('{malformed historical log')
        before = self.log.read_bytes()
        result = self.callback()
        self.assertTrue(result['ok'])
        self.assertEqual(result['publicationLog']['status'], 'failed')
        self.assertTrue(result['publicationLog']['error'])
        self.assertEqual(before, self.log.read_bytes())
        self.assertEqual(len(json.loads(self.calendar.read_text())), 1)

    def test_calendar_failure_does_not_forward_or_hide_original_bytes(self):
        self.calendar.parent.mkdir(parents=True)
        self.calendar.write_text('{malformed calendar')
        before = self.calendar.read_bytes()
        result = self.callback()
        self.assertFalse(result['ok'])
        self.assertFalse(result['skipped'])
        self.assertIsNone(result['entry'])
        self.assertEqual(result['publicationLog']['status'], 'skipped')
        self.assertEqual(before, self.calendar.read_bytes())
        self.assertFalse(self.log.exists())
        self.calendar.write_text('[]')
        with patch('content_planning.atomic_json', side_effect=OSError('isolated write failure')):
            self.assertFalse(self.callback()['ok'])
        self.assertEqual(self.calendar.read_text(), '[]')
        self.assertFalse(self.log.exists())

    def test_invalid_and_unscoped_callback_rejected_before_writes(self):
        for fields in [{'sourceDescription': ''}, {'forwardLog': 'false'}, {'source': 'untrusted'},
                       {'note': 1}, {'workspace': '/outside'}, {'title': '-x', 'caller': 'override'}]:
            request = {'operation': 'schedule.recordPublish', 'platform': '小红书', 'title': '合成测试',
                       'sourceDescription': '明确合成测试，无实际发布', **fields}
            with self.assertRaises(ValueError):
                execute(self.workspace, request)
        self.assertFalse(self.calendar.exists())
        self.assertFalse(self.log.exists())


if __name__ == '__main__':
    unittest.main()
