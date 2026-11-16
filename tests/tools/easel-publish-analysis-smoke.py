"""Original publish analysis, including real tracker exports and timezone boundaries."""
import hashlib
import importlib.util
import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('base', Path(__file__).with_name('easel-skill-task-smoke.py'))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)


def entry(title, hour, likes, kind, tags):
    return {'id': title, 'title': title, 'profile': 'example', 'platform': 'xhs', 'type': kind,
            'published_at': f'2026-10-01T{hour}:00:00', 'tags': tags,
            'initial_metrics': {'views': likes * 10, 'likes': likes, 'comments': 0, 'shares': 0}}


class PublishAnalysisSmoke(base.SkillTaskSmoke):
    def setUp(self):
        super().setUp()
        self.entries = [entry('A', '08', 10, '图文', ['日常', '教程']),
                        entry('B', '20', 30, '视频', ['日常', '效率'])]
        self.source = self.workspace / 'events.json'
        self.source.write_text(json.dumps({'version': '1.0', 'entries': self.entries}))

    def analyze(self, mode, **extra):
        before = self.source.read_bytes()
        result = self.call({'operation': 'publish-analysis.run', 'mode': mode,
                            'inputPath': self.source.name, 'outputPath': f'outputs/{mode}.json',
                            'sourceDescription': '人工提供的隔离发布记录，不是实际发布', **extra}, timeout=30)
        self.assertEqual(result['kind'], 'publish_analysis_report')
        self.assertEqual(self.source.read_bytes(), before)
        self.assertEqual(result['inputSha256'], 'sha256:' + hashlib.sha256(before).hexdigest())
        artifact = result['artifacts'][0]
        file = self.workspace / artifact['path']
        self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(file.read_bytes()).hexdigest())
        self.assertEqual(self.call({'operation': 'production.get', 'id': Path(result['recordPath']).stem})[
            'record']['value'], result)
        return result

    def test_time_tags_types_and_original_all_semantics(self):
        time = self.analyze('time')['analysis']['mode_A_time']
        self.assertEqual(time['top3_slots'][0]['bucket'], '晚间')
        tags = self.analyze('tags')['analysis']['mode_B_tags']
        self.assertEqual(tags['top5'][0]['tag'], '效率')
        types = self.analyze('types')['analysis']['mode_C_types']
        self.assertEqual(types['winners']['likes'], '视频')
        all_modes = self.analyze('all')['analysis']
        self.assertEqual(set(all_modes), {'summary', 'mode_A_time', 'mode_B_tags', 'mode_C_types'})

    def export_followers(self):
        for day, followers in [('2026-10-01', 100), ('2026-10-02', 120), ('2026-10-03', 125)]:
            self.call({'operation': 'tracking.run', 'mode': 'snapshot', 'profile': 'example',
                       'platform': 'xhs', 'date': day, 'followers': followers,
                       'outputPath': f'outputs/snapshot-{day}.json', 'sourceDescription': '隔离观测数据'})
        self.call({'operation': 'tracking.run', 'mode': 'export-followers', 'profile': 'example',
                   'platform': 'xhs', 'followerPath': 'outputs/followers.json',
                   'outputPath': 'outputs/follower-export.json', 'sourceDescription': '隔离快照派生导出'})

    def test_growth_consumes_actual_tracker_export(self):
        self.export_followers()
        result = self.analyze('growth', followerPath='outputs/followers.json')
        row = result['analysis']['mode_D_growth']['ranking'][0]
        self.assertEqual(row['delta_24h'], 20)
        self.assertEqual(row['delta_7d'], 25)

    def test_timezone_aware_events_and_calendar_dates_require_explicit_zone(self):
        self.export_followers()
        self.entries[0]['published_at'] += '+08:00'
        self.source.write_text(json.dumps({'entries': self.entries}))
        request = {'operation': 'publish-analysis.run', 'mode': 'growth', 'inputPath': 'events.json',
                   'followerPath': 'outputs/followers.json', 'outputPath': 'outputs/growth.json',
                   'sourceDescription': '隔离数据'}
        message = self.call(request, code=2)
        self.assertIn('timeZone', message)
        self.assertFalse((self.workspace / 'outputs/growth.json').exists())
        report = self.analyze('growth', followerPath='outputs/followers.json', timeZone='Asia/Shanghai')
        self.assertEqual(report['analysis']['mode_D_growth']['ranking'][0]['delta_24h'], 20)

    def test_missing_follower_data_is_explicitly_skipped_not_fake_growth(self):
        result = self.analyze('growth')
        self.assertTrue(result['analysis']['mode_D_growth']['skipped'])
        self.assertTrue(result['limitations'])

    def test_growth_windows_use_elapsed_utc_hours_across_dst(self):
        self.entries = [entry('DST', '00', 10, '图文', [])]
        self.entries[0]['published_at'] = '2026-11-01T00:30:00-04:00'
        self.source.write_text(json.dumps({'entries': self.entries}))
        (self.workspace / 'followers.json').write_text(json.dumps({'snapshots': [
            {'recorded_at': '2026-11-01', 'platform': 'xhs', 'profile': 'example', 'followers': 100},
            {'recorded_at': '2026-11-02', 'platform': 'xhs', 'profile': 'example', 'followers': 120}]}))
        report = self.analyze('growth', followerPath='followers.json', timeZone='America/New_York')
        row = report['analysis']['mode_D_growth']['ranking'][0]
        self.assertIsNone(row['delta_24h'])
        self.assertEqual(row['delta_48h'], 20)

    def test_partial_metrics_keep_original_coverage_and_warn_about_proxy_score(self):
        self.entries[0]['initial_metrics'] = {'likes': 10}
        self.source.write_text(json.dumps({'entries': self.entries}))
        result = self.analyze('all')
        self.assertEqual(result['analysis']['summary']['metric_coverage']['views'], 0.5)
        self.assertTrue(any('proxy' in x for x in result['limitations']))

    def test_growth_never_mix_accounts_when_event_profile_is_unknown(self):
        self.entries[0].pop('profile')
        self.source.write_text(json.dumps({'entries': self.entries}))
        (self.workspace / 'followers.json').write_text(json.dumps({'snapshots': [
            {'recorded_at': '2026-10-01', 'platform': 'xhs', 'profile': 'one', 'followers': 10},
            {'recorded_at': '2026-10-02', 'platform': 'xhs', 'profile': 'two', 'followers': 1000}]}))
        self.call({'operation': 'publish-analysis.run', 'mode': 'growth', 'inputPath': 'events.json',
                   'followerPath': 'followers.json', 'outputPath': 'outputs/mixed.json',
                   'sourceDescription': '隔离数据'}, code=2)
        self.assertFalse((self.workspace / 'outputs/mixed.json').exists())

    def test_invalid_input_and_overwrite_do_not_change_sources(self):
        common = {'operation': 'publish-analysis.run', 'mode': 'all', 'inputPath': 'events.json',
                  'outputPath': 'outputs/report.json', 'sourceDescription': '隔离数据'}
        for extra in [{'outputPath': 'outputs/_schedule.json'}, {'provider': 'unexpected'},
                      {'inputPath': '../outside.json'}, {'timeZone': 'No/Such_Zone'},
                      {'followerPath': 'missing.json'}]:
            self.call({**common, **extra}, code=2)
        self.analyze('all')
        self.call({**common, 'outputPath': 'outputs/all.json'}, code=2)

    def test_defaults_read_legacy_without_copying_events_or_plugin_changes(self):
        target = self.workspace / 'outputs/publish-log.json'
        target.parent.mkdir(parents=True)
        target.write_bytes(self.source.read_bytes())
        plugin = base.MODULES.parent
        before = {p.relative_to(plugin).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                  for p in plugin.rglob('*') if p.is_file()}
        result = self.call({'operation': 'publish-analysis.run', 'mode': 'all',
                            'outputPath': 'outputs/legacy-report.json', 'sourceDescription': '隔离旧日志'})
        self.assertEqual(result['inputPath'], 'outputs/publish-log.json')
        self.assertFalse((self.workspace / 'outputs/_analytics/publish-log.json').exists())
        prepared = self.call({'operation': 'skills.prepare', 'name': 'skill-publish-analytics',
                              'input': '解读已有记录；不执行发布'})
        self.assertIn('publish-analysis.run', prepared['prompt'])
        self.assertEqual(len(prepared['references']), 2)
        after = {p.relative_to(plugin).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in plugin.rglob('*') if p.is_file()}
        self.assertEqual(after, before)


if __name__ == '__main__':
    unittest.main()
