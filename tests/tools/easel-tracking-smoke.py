"""Real original tracking commands through the workspace-owned public bridge."""
import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    'skill_task_smoke', Path(__file__).with_name('easel-skill-task-smoke.py'))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)


class TrackingSmoke(base.SkillTaskSmoke):
    def tracking(self, mode, name, **options):
        value = self.call({'operation': 'tracking.run', 'mode': mode,
                           'outputPath': f'outputs/{name}.json',
                           'sourceDescription': '隔离练习数据，不是实际平台指标', **options}, timeout=30)
        self.assertEqual(value['kind'], 'tracking_report')
        self.assertFalse(value['requiresNetwork'])
        for artifact in value['artifacts']:
            file = self.workspace / artifact['path']
            self.assertEqual(artifact['bytes'], file.stat().st_size)
            self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(file.read_bytes()).hexdigest())
        restored = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
        self.assertEqual(restored['record']['value'], value)
        return value

    def snapshot(self, date, followers, name=None, platform='小红书', **fields):
        return self.tracking('snapshot', name or date, profile='example', platform=platform,
                             date=date, followers=followers, **fields)

    def test_four_modes_and_authoritative_snapshot_reload(self):
        posts = self.workspace / 'posts.json'
        for day, followers, likes in [('2026-10-01', 100, 10), ('2026-10-02', 120, 30),
                                       ('2026-10-03', 125, 35)]:
            posts.write_text(json.dumps([{'title': '示例帖子', 'published_at': '2026-10-01',
                                         'likes': likes, 'collects': 1, 'comments': 0, 'shares': 0}]))
            result = self.snapshot(day, followers, postsPath='posts.json')
            file = self.workspace / result['snapshotPath']
            self.assertEqual(json.loads(file.read_text())['account_metrics']['followers'], followers)
        before = {p: p.read_bytes() for p in (self.workspace / 'outputs/_analytics/snapshots').rglob('*.json')}
        trend = self.tracking('trend', 'trend', profile='example', platform='小红书')
        self.assertEqual(trend['analysis']['current'], 125)
        self.assertEqual(trend['analysis']['range']['points'], 3)
        self.assertEqual([p['growth'] for p in trend['analysis']['per_point']], [20, 5])
        lifecycle = self.tracking('lifecycle', 'lifecycle', profile='example', platform='小红书',
                                  postTitle='示例帖子')
        self.assertEqual([p['likes'] for p in lifecycle['analysis']['series']], [10, 30, 35])
        self.assertEqual(lifecycle['analysis']['peak_increment'], 20)
        exported = self.tracking('export-followers', 'export', profile='example', platform='小红书',
                                 followerPath='outputs/follower-data.json')
        follower = json.loads((self.workspace / 'outputs/follower-data.json').read_text())
        self.assertEqual(follower['version'], '1.0')
        self.assertEqual([p['followers'] for p in follower['snapshots']], [100, 120, 125])
        self.assertEqual(exported['analysis']['snapshots'], 3)
        self.assertEqual({p: p.read_bytes() for p in before}, before)

    def test_snapshot_delta_never_uses_another_platform_or_future_date(self):
        self.snapshot('2026-10-01', 100, 'xhs-one')
        self.snapshot('2026-10-02', 10000, 'douyin-two', platform='抖音')
        self.snapshot('2026-10-10', 1000, 'xhs-future')
        result = self.snapshot('2026-10-03', 120, 'xhs-three')
        self.assertEqual(result['analysis']['delta_vs_last']['followers'], 20)
        self.assertEqual(result['analysis']['last_snapshot_date'], '2026-10-01')

    def test_same_day_update_keeps_prior_immutable_receipt(self):
        first = self.snapshot('2026-10-01', 100, 'original')
        original = (self.workspace / 'outputs/original.json').read_bytes()
        second = self.snapshot('2026-10-01', 110, 'corrected')
        self.assertEqual(json.loads((self.workspace / second['snapshotPath']).read_text())[
            'account_metrics']['followers'], 110)
        self.assertEqual((self.workspace / 'outputs/original.json').read_bytes(), original)
        restored = self.call({'operation': 'production.get', 'id': Path(first['recordPath']).stem})
        self.assertEqual(restored['record']['value']['analysis']['snapshot']['account_metrics']['followers'], 100)

    def test_original_legacy_read_fallback_and_current_precedence(self):
        old = self.workspace / 'outputs/analytics/snapshots/example/小红书/2026-10-01.json'
        old.parent.mkdir(parents=True)
        old.write_text(json.dumps({'date': '2026-10-01', 'profile': 'example', 'platform': '小红书',
                                   'account_metrics': {'followers': 90}, 'post_snapshots': []}))
        legacy_bytes = old.read_bytes()
        self.assertEqual(self.tracking('trend', 'legacy', profile='example', platform='小红书')[
            'analysis']['current'], 90)
        self.snapshot('2026-10-01', 100, 'current')
        self.assertEqual(self.tracking('trend', 'precedence', profile='example', platform='小红书')[
            'analysis']['current'], 100)
        self.assertEqual(old.read_bytes(), legacy_bytes)

    def test_multiple_platform_trend_requires_explicit_platform(self):
        self.snapshot('2026-10-01', 100, 'xhs')
        self.snapshot('2026-10-01', 10000, 'douyin', platform='抖音')
        message = self.call({'operation': 'tracking.run', 'mode': 'trend', 'profile': 'example',
                             'outputPath': 'outputs/mixed.json', 'sourceDescription': '隔离数据'}, code=2)
        self.assertIn('platform', message)
        self.assertFalse((self.workspace / 'outputs/mixed.json').exists())

    def test_invalid_input_fails_before_business_writes(self):
        common = {'operation': 'tracking.run', 'mode': 'snapshot', 'profile': 'example',
                  'platform': '小红书', 'date': '2026-10-01', 'followers': 10,
                  'sourceDescription': '隔离数据', 'outputPath': 'outputs/report.json'}
        for change in [{'profile': '../outside'}, {'date': '../outside'}, {'date': '2026-02-30'},
                       {'followers': True}, {'followers': -1}, {'provider': 'surprise'},
                       {'outputPath': 'outputs/_schedule.json'}, {'outputPath': 'outputs/../outside.json'},
                       {'outputPath': 'outputs/production-records/receipt.json'}, {'metric': 'likes'},
                       {'postsPath': 'missing.json'}, {'postsPath': None}, {'postsPath': ''}]:
            self.call({**common, **change}, code=2)
        self.assertFalse((self.workspace / 'outputs/_analytics').exists())
        self.assertFalse((self.workspace / 'outputs/report.json').exists())

    def test_overwrite_refusal_does_not_change_snapshot(self):
        first = self.snapshot('2026-10-01', 100, 'occupied')
        before = (self.workspace / first['snapshotPath']).read_bytes()
        self.call({'operation': 'tracking.run', 'mode': 'snapshot', 'profile': 'example',
                   'platform': '小红书', 'date': '2026-10-01', 'followers': 200,
                   'sourceDescription': '隔离数据', 'outputPath': 'outputs/occupied.json'}, code=2)
        self.assertEqual((self.workspace / first['snapshotPath']).read_bytes(), before)

    def test_large_or_non_finite_post_payload_is_rejected_before_snapshot_write(self):
        source = self.workspace / 'posts.json'
        for post in [{'title': 'Large', 'content': 'x' * (2 * 1024 * 1024)},
                     {'title': 'Non-finite', 'extra': float('nan')}]:
            source.write_text(json.dumps([post]))
            self.call({'operation': 'tracking.run', 'mode': 'snapshot', 'profile': 'example',
                       'platform': '小红书', 'date': '2026-10-01', 'followers': 1,
                       'postsPath': 'posts.json', 'sourceDescription': '隔离数据',
                       'outputPath': 'outputs/too-big.json'}, code=2)
            self.assertFalse((self.workspace / 'outputs/_analytics').exists())

    def test_analytics_symlink_outside_workspace_is_rejected(self):
        external = self.workspace.parent / (self.workspace.name + '-outside')
        external.mkdir()
        try:
            (self.workspace / 'outputs').mkdir()
            (self.workspace / 'outputs/_analytics').symlink_to(external, target_is_directory=True)
            self.call({'operation': 'tracking.run', 'mode': 'snapshot', 'profile': 'example',
                       'platform': '小红书', 'date': '2026-10-01', 'followers': 1,
                       'sourceDescription': '隔离数据', 'outputPath': 'outputs/escape.json'}, code=2)
            self.assertEqual(list(external.iterdir()), [])
        finally:
            external.rmdir()

    def test_task_resource_and_plugin_immutability(self):
        plugin = base.MODULES.parent
        before = {p.relative_to(plugin).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                  for p in plugin.rglob('*') if p.is_file()}
        prepared = self.call({'operation': 'skills.prepare', 'name': 'skill-data-tracker',
                              'input': '使用提供的观测数据，不抓取平台'})
        self.assertIn('tracking.run', prepared['prompt'])
        self.assertEqual(len(prepared['references']), 1)
        self.snapshot('2026-10-01', 10)
        after = {p.relative_to(plugin).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in plugin.rglob('*') if p.is_file()}
        self.assertEqual(after, before)

    def test_platform_snapshot_and_export_profile_symlinks_cannot_escape(self):
        with tempfile.TemporaryDirectory(prefix='easel-tracking-external-') as folder:
            outside = Path(folder)
            root = self.workspace / 'outputs/_analytics/snapshots'
            (root / 'example').mkdir(parents=True)
            (root / 'example/xhs').symlink_to(outside, target_is_directory=True)
            self.call({'operation': 'tracking.run', 'mode': 'snapshot', 'profile': 'example',
                       'platform': 'xhs', 'date': '2026-10-01', 'followers': 1,
                       'sourceDescription': '隔离数据', 'outputPath': 'outputs/platform-escape.json'}, code=2)
            self.assertEqual(list(outside.iterdir()), [])
            (root / 'alias').symlink_to(outside, target_is_directory=True)
            self.call({'operation': 'tracking.run', 'mode': 'export-followers',
                       'sourceDescription': '隔离数据', 'outputPath': 'outputs/export-escape.json',
                       'followerPath': 'outputs/followers-escape.json'}, code=2)
            self.assertFalse((self.workspace / 'outputs/followers-escape.json').exists())


if __name__ == '__main__':
    unittest.main()
