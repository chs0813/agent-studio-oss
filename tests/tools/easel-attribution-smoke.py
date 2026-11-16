"""Original offline attribution through the public bridge, with real persisted outputs."""
import hashlib
import importlib.util
import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    "skill_task_smoke", Path(__file__).with_name("easel-skill-task-smoke.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

POSTS = [
    {"title": "A", "likes": 10, "comments": 1, "views": 100,
     "shares": 0, "saves": 2, "collects": 2, "pillar": "教程", "type": "图文"},
    {"title": "B", "likes": 5, "comments": 10, "views": 200,
     "shares": 1, "saves": 3, "collects": 3, "pillar": "问答", "type": "图文"}]


class AttributionSmoke(base.SkillTaskSmoke):
    def test_analysis_does_not_mutate_the_plugin_package(self):
        plugin = base.MODULES.parent
        def snapshot():
            return {p.relative_to(plugin).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                    for p in plugin.rglob('*') if p.is_file()}
        before = snapshot()
        self.report('score', POSTS)
        self.assertEqual(snapshot(), before, 'Runtime analysis changed the immutable plugin tree')

    def report(self, mode, data, suffix='.json', **options):
        source = self.workspace / (mode + suffix)
        source.write_text(json.dumps(data, ensure_ascii=False) if suffix == '.json' else data)
        before = source.read_bytes()
        value = self.call({"operation": "attribution.run", "mode": mode,
                           "inputPath": source.name, "outputPath": f"outputs/{source.name}.report.json",
                           "sourceDescription": "隔离练习数据，非真实账号", **options},
                          timeout=90 if mode == 'comments' else 30)
        self.assertEqual(source.read_bytes(), before)
        self.assertEqual(value['inputSha256'], 'sha256:' + hashlib.sha256(before).hexdigest())
        artifact = value['artifacts'][0]
        path = self.workspace / artifact['path']
        self.assertEqual(artifact['mediaType'], 'application/json')
        self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(json.loads(path.read_text())['analysis'], value['analysis'])
        record_id = Path(value['recordPath']).stem
        restored = self.call({"operation": "production.get", "id": record_id})
        self.assertEqual(restored['record']['value'], value)
        return value

    def test_roi_keeps_unknown_metrics_null_and_computes_known_costs(self):
        value = self.report('roi', [
            {"name": "投放", "ad_spend": 100, "production_cost": 100,
             "impressions": 1000, "clicks": 100, "conversions": 4, "avg_order_value": 100,
             "comments": "附加备注，不参与原 ROI 计算"},
            {"name": "缺数据", "impressions": 100}])
        paid, organic = value['analysis']['ranking']
        self.assertEqual(paid['metrics']['roi_pct'], 100)
        self.assertEqual(paid['metrics']['profit'], 200)
        self.assertIsNone(organic['metrics']['roi_pct'])
        self.assertIsNone(organic['metrics']['ctr_pct'])

    def test_scoring_preserves_original_formula_and_top_percent(self):
        value = self.report('score', POSTS, topPct=50)
        self.assertEqual(value['analysis']['top_posts'][0]['title'], 'B')
        self.assertEqual(value['analysis']['top_posts'][0]['engagement_score'], 35)

    def test_single_campaign_keeps_original_mode_a_output(self):
        value = self.report('roi', {'name': 'Single', 'ad_spend': 100,
                                   'production_cost': 100, 'conversions': 4, 'avg_order_value': 100})
        self.assertEqual(value['analysis']['name'], 'Single')
        self.assertEqual(value['analysis']['metrics']['roi_pct'], 100)

    def test_postmortem_and_monthly_review_use_original_statistics(self):
        value = self.report('postmortem', POSTS, topPct=50)
        self.assertEqual(value['analysis']['top_posts'][0]['title'], 'B')
        self.assertTrue(value['analysis']['summary']['warning'])
        review = self.report('review', {'posts': POSTS, 'month': '2026-09', 'platform': '小红书'})
        self.assertEqual(len(review['analysis']['per_post']), 2)
        self.assertTrue(review['analysis']['warnings'])

    def test_comments_use_original_hybrid_analysis_and_do_not_send_replies(self):
        value = self.report('comments', ['谢谢分享，非常有用', '太差了浪费时间', '怎么购买？'])
        self.assertEqual(value['analysis']['total'], 3)
        self.assertIn('规则词表', ' '.join(value['limitations']))
        self.assertIn('SnowNLP', ' '.join(value['limitations']))
        self.assertFalse(value['requiresNetwork'])

    def test_original_csv_and_text_comment_inputs(self):
        csv = self.report('comments', 'id,comment_text\n1,谢谢分享\n2,怎么购买\n',
                          suffix='.csv', column='comment_text')
        text = self.report('comments', '谢谢分享\n怎么购买\n', suffix='.txt')
        self.assertEqual(csv['analysis']['total'], 2)
        self.assertEqual(text['analysis']['total'], 2)

    def test_five_skill_tasks_use_the_existing_analyzer_instructions(self):
        for name in ['roi-calculator', 'skill-post-scorer', 'skill-content-postmortem',
                     'skill-comment-insights', 'skill-social-performance-review']:
            prepared = self.call({'operation': 'skills.prepare', 'name': name,
                                  'input': '仅分析给定练习数据，保存离线报告，不发布。'})
            self.assertIn('attribution.run', prepared['prompt'])
            self.assertIn('当前 Studio 离线归因接线', prepared['prompt'])

    def test_missing_scoring_data_and_unsafe_paths_are_rejected_without_outputs(self):
        (self.workspace / 'posts.json').write_text('[{"title":"unknown","likes":5}]')
        request = {"operation": "attribution.run", "mode": "score", "inputPath": "posts.json",
                   "outputPath": "outputs/rejected.json", "sourceDescription": "用户给定数据"}
        error = self.call(request, code=2)
        self.assertIn('Missing observed metric', error)
        for fields in [{'inputPath': '../outside.json'}, {'outputPath': '../outside.json'},
                       {'outputPath': '.easel-studio/state.json'}, {'topPct': True},
                       {'sourceDescription': ''}]:
            self.call({**request, **fields}, code=2)
        self.assertFalse((self.workspace / 'outputs/rejected.json').exists())
        self.assertFalse((self.workspace / 'outputs/production-records').exists())

    def test_reports_cannot_create_calendar_or_receipt_metadata(self):
        (self.workspace / 'observed.json').write_text(json.dumps(POSTS))
        for output in ['outputs/_schedule.json', 'outputs/_ideas.json',
                       'outputs/production-records/0123456789abcdef0123456789abcdef.json']:
            self.call({'operation': 'attribution.run', 'mode': 'score',
                       'inputPath': 'observed.json', 'outputPath': output,
                       'sourceDescription': '隔离练习数据'}, code=2)
            self.assertFalse((self.workspace / output).exists())


if __name__ == '__main__':
    unittest.main()
