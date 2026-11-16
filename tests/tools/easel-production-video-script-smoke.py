"""Real video-script task preparation and result validation.

`prepare` must hand the original skill document to the existing Agent session owner without calling a
model, and `validate` must judge a produced script with the original wordcount.py rather than an
estimate. The scripts used here are synthetic and exist only to exercise the checks: they are not
evidence of natural writing quality.
"""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
SKILL_DOCUMENT = MODULES / 'vendor/skills/video-script/SKILL.md'
SKILL_SHA256 = '3b06a2078a62ff2b2e329d540afbe914390b6e9b042afbc0b3336baecfcc71d7'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths  # noqa: E402
import content_profiles  # noqa: E402
import content_skills  # noqa: E402
import production_video_script  # noqa: E402


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def short_script(characters, hooks=3, cta=True, ending='', spans=((0, 3), (3, 8), (8, 20), (20, 30))):
    """Build a synthetic 30-second script whose narration totals `characters` CJK characters."""
    per = [characters // 4] * 4
    for index in range(characters - sum(per)):
        per[index] += 1
    chunks = ['字' * size for size in per]
    hook_types = ['好奇缺口（18 分）', '模式打断（17 分）', '身份触发（16 分）', '痛点共鸣（15 分）',
                  '权威背书（14 分）'][:hooks]
    body = ['# 视频脚本：合成测试脚本',
            '',
            '- 主题：合成测试',
            '- 目标时长：30 秒',
            '- 平台：抖音',
            '- 内容类型：科普',
            '- 调性：对话感',
            '',
            '## Hook 变体评分']
    body += ['%d. %s' % (index + 1, name) for index, name in enumerate(hook_types)]
    body += ['', '## 分秒脚本']
    labels = ['HOOK', '痛点', '方案', '收尾' + ('CTA' if cta else '')]
    for index, label in enumerate(labels):
        heading = label if index >= len(spans) else '[%s-%ss] %s' % (*spans[index], label)
        body += ['', heading, '【镜头切换】',
                 '口播: ' + chunks[index], '字幕: 合成字幕', '画面: 合成画面']
    if ending:
        body += ['', ending]
    body += ['', '## 剪辑备注', '合成素材。']
    return '\n'.join(body) + '\n'


class VideoScriptSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-video-script-')
        self.workspace = Path(self.temporary.name) / 'workspace'
        self.workspace.mkdir()
        self.paths = ContentPaths(self.workspace)

    def tearDown(self):
        self.temporary.cleanup()

    def write(self, relative, text):
        path = self.workspace / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')
        return relative

    def run_operation(self, request, ok=True):
        try:
            value = production_video_script.execute(self.paths, request)
        except (ValueError, OSError) as error:
            if ok:
                self.fail('video script unexpectedly failed: ' + str(error))
            return str(error)
        if not ok:
            self.fail('video script unexpectedly passed: ' + json.dumps(value, ensure_ascii=False))
        return value

    def test_prepare_hands_the_original_skill_to_the_existing_agent_owner(self):
        value = self.run_operation({'operation': 'script.run', 'mode': 'prepare',
                                    'topic': '合成主题', 'targetSeconds': 30, 'platform': '抖音',
                                    'contentType': '科普', 'tone': '轻松',
                                    'keyPoints': '要点一、要点二'})
        self.assertEqual(value['kind'], 'script_task')
        self.assertEqual(value['skill'], 'video-script')
        self.assertEqual(value['skillSha256'], 'sha256:' + SKILL_SHA256)
        self.assertEqual(value['sourceAuthority'], 'skills/openclaw/video-script/SKILL.md')
        self.assertEqual(value['mode'], 'short')
        self.assertEqual(value['targetCount'], round(30 / 60 * 250))
        # The real skill body and its own quality gate reach the Agent verbatim.
        self.assertIn(SKILL_DOCUMENT.read_text(encoding='utf-8').strip()[:120], value['prompt'])
        self.assertIn('wordcount.py', value['prompt'])
        self.assertIn('social_count', value['prompt'])
        self.assertIn('target":125', value['prompt'])
        self.assertIn('要点一、要点二', value['prompt'])
        self.assertIn('outputs/合成主题/script.md', value['prompt'])
        self.assertIn('outputs/合成主题/narration.txt', value['prompt'])
        self.assertIn('不要', value['prompt'])
        self.assertEqual(value['expectedOutputs'],
                         {'script': 'outputs/合成主题/script.md',
                          'narration': 'outputs/合成主题/narration.txt'})
        # No model, no subprocess, no artifact: this is a prepared task, not a produced script.
        self.assertNotIn('artifacts', value)

    def test_prepare_includes_the_original_referenced_guide(self):
        value = self.run_operation({'operation': 'script.run', 'mode': 'prepare',
                                    'topic': '缺口', 'targetSeconds': 600, 'keyPoints': '要点'})
        self.assertEqual(value['mode'], 'long')
        self.assertEqual(value['missingReferences'], [])
        guide = MODULES / 'vendor/skills/video-script/references/retention-scripting-guide.md'
        self.assertIn(guide.read_text(encoding='utf-8'), value['prompt'])
        self.assertEqual(value['references'], [{'path': 'references/retention-scripting-guide.md',
                         'sha256': 'sha256:' + hashlib.sha256(guide.read_bytes()).hexdigest()}])

    def test_prepare_includes_the_selected_profile_when_one_is_chosen(self):
        content_profiles.execute(self.paths, {'operation': 'profiles.create', 'name': '脚本验收'})
        for filename, content in {'identity.md': '品牌：合成实验室',
                                  'style.md': '短句、具体事实'}.items():
            content_profiles.execute(self.paths, {'operation': 'profiles.writeFile',
                                                  'name': '脚本验收', 'filename': filename,
                                                  'content': content})
        content_profiles.execute(self.paths, {'operation': 'profiles.select', 'name': '脚本验收'})
        value = self.run_operation({'operation': 'script.run', 'mode': 'prepare',
                                    'topic': '画像', 'targetSeconds': 20, 'keyPoints': '要点'})
        self.assertEqual(value['profile'], '脚本验收')
        self.assertIn('创作者画像：脚本验收', value['prompt'])
        self.assertIn('品牌：合成实验室', value['prompt'])

    def test_prepare_rejects_bad_inputs(self):
        base = {'operation': 'script.run', 'mode': 'prepare', 'topic': '守卫',
                'targetSeconds': 30, 'keyPoints': '要点'}
        for request in [
            {key: item for key, item in base.items() if key != 'targetSeconds'},
            {**base, 'targetSeconds': 6},
            {**base, 'targetSeconds': 1801},
            {**base, 'targetSeconds': 30.5},
            {**base, 'targetSeconds': True},
            {key: item for key, item in base.items() if key != 'keyPoints'},
            {**base, 'keyPoints': '   '},
            {**base, 'keyPoints': 'x' * 2001},
            {**base, 'platform': '微博'},
            {**base, 'tone': '亢奋'},
            {**base, 'contentType': 'x' * 41},
            {**base, 'unknown': 1},
            {**base, 'scriptPath': 'outputs/x/script.md'},
            {**base, 'topic': '../escape'},
            {**base, 'mode': 'render'},
        ]:
            with self.subTest(request=request):
                self.run_operation(request, ok=False)

    def test_validate_judges_a_well_formed_script_with_the_original_wordcount(self):
        self.write('outputs/synthetic/script.md', short_script(125))
        value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                    'scriptPath': 'outputs/synthetic/script.md', 'targetSeconds': 30})
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(value['exitCode'], 0)
        self.assertEqual(value['mode'], 'short')
        self.assertEqual(value['narration']['origin'], 'script-markers')
        self.assertEqual(value['narration']['check']['actual'], 125)
        self.assertEqual(value['narration']['check']['metric'], 'social_count')
        self.assertEqual(value['narration']['check']['target'], 125)
        self.assertTrue(value['narration']['check']['pass'])
        self.assertEqual(value['timecodes']['count'], 4)
        self.assertTrue(value['timecodes']['monotonic'])
        self.assertTrue(value['timecodes']['coversTarget'])
        self.assertEqual(sorted(value['hook']['variants']),
                         ['好奇缺口', '模式打断', '身份触发'])
        self.assertTrue(value['callToAction'])
        self.assertEqual(value['forbiddenEndings'], [])
        self.assertTrue(all(value['required'].values()))
        self.assertEqual(value['advisories'], [])
        self.assertEqual(value['scriptSha256'], 'sha256:' + sha(
            self.workspace / 'outputs/synthetic/script.md'))
        self.assertEqual(value['sourceAuthority'], 'skills/openclaw/video-script/SKILL.md')

    def test_validate_uses_an_explicit_narration_file_as_the_authority(self):
        self.write('outputs/synthetic/script.md', short_script(400))
        self.write('outputs/synthetic/narration.txt', '字' * 125)
        value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                    'scriptPath': 'outputs/synthetic/script.md',
                                    'narrationPath': 'outputs/synthetic/narration.txt',
                                    'targetSeconds': 30})
        self.assertEqual(value['narration']['origin'], 'narration-file')
        self.assertEqual(value['narration'].get('path'), 'outputs/synthetic/narration.txt')
        self.assertEqual(value['narration'].get('sha256'), 'sha256:' + sha(
            self.workspace / 'outputs/synthetic/narration.txt'))
        self.assertEqual(value['narration']['check']['actual'], 125)
        self.assertEqual(value['status'], 'passed')

    def test_validate_reports_the_real_duration_shortfall_and_overshoot(self):
        for characters, status, expected in [(60, 'under', '补'), (400, 'over', '删')]:
            with self.subTest(characters=characters):
                self.write('outputs/%d/script.md' % characters, short_script(characters))
                value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                            'scriptPath': 'outputs/%d/script.md' % characters,
                                            'targetSeconds': 30})
                self.assertEqual(value['status'], 'failed')
                self.assertEqual(value['exitCode'], 1)
                check = value['narration']['check']
                self.assertEqual(check['status'], status)
                self.assertGreater(check['adjust'], 0)
                self.assertIn(expected, check['advice'])
                self.assertFalse(value['required']['narration'])

    def test_validate_fails_each_documented_structural_rule(self):
        cases = [
            ('outputs/hook/script.md', short_script(125, hooks=2), 'hook'),
            ('outputs/cta/script.md', short_script(125, cta=False), 'callToAction'),
            ('outputs/ending/script.md', short_script(125, ending='感谢观看'), 'ending'),
            ('outputs/gap/script.md',
             short_script(125, spans=((0, 3), (3, 8), (8, 20), (20, 25))), 'timecodes'),
            ('outputs/overlap/script.md',
             short_script(125, spans=((0, 8), (3, 8), (8, 20), (20, 30))), 'timecodes'),
            ('outputs/none/script.md',
             short_script(125, spans=()), 'timecodes'),
            ('outputs/order/script.md',
             short_script(125, spans=((3, 8), (0, 3), (8, 20), (20, 30))), 'timecodes'),
            ('outputs/missing-start/script.md',
             short_script(125, spans=((2, 3), (3, 8), (8, 20), (20, 30))), 'timecodes'),
            ('outputs/internal-gap/script.md',
             short_script(125, spans=((0, 3), (3, 8), (12, 20), (20, 30))), 'timecodes'),
            ('outputs/empty-shot/script.md',
             short_script(125, spans=((0, 3), (3, 3), (3, 20), (20, 30))), 'timecodes'),
        ]
        for path, text, failing in cases:
            with self.subTest(path=path):
                self.write(path, text)
                value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                            'scriptPath': path, 'targetSeconds': 30})
                self.assertEqual(value['status'], 'failed', path)
                self.assertEqual(value['exitCode'], 1, path)
                self.assertFalse(value['required'][failing], path)

    def test_validate_preserves_mixed_timecode_order_and_boundary_tolerance(self):
        text = short_script(125, spans=((0, 3), (3.5, 8), (8, 20), (20, 30)))
        text = text.replace('[8-20s]', '[00:08-00:20]')
        self.write('outputs/mixed/script.md', text)
        value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                    'scriptPath': 'outputs/mixed/script.md', 'targetSeconds': 30})
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(value['timecodes']['spans'], [[0, 3], [3.5, 8], [8, 20], [20, 30]])

        text = short_script(125, spans=((3, 8), (0, 3), (8, 20), (20, 30)))
        text = text.replace('[3-8s]', '[00:03-00:08]')
        self.write('outputs/mixed-order/script.md', text)
        value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                    'scriptPath': 'outputs/mixed-order/script.md', 'targetSeconds': 30})
        self.assertEqual(value['status'], 'failed')
        self.assertEqual(value['timecodes']['spans'], [[3, 8], [0, 3], [8, 20], [20, 30]])

    def test_validate_requires_narration_markers_or_a_narration_file(self):
        self.write('outputs/bare/script.md', '# 只有标题\n\n[0-3s] HOOK\n字幕: 无口播\n')
        message = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                      'scriptPath': 'outputs/bare/script.md',
                                      'targetSeconds': 30}, ok=False)
        self.assertIn('口播', message)

    def test_validate_switches_to_long_mode_and_requires_the_three_stage_hook(self):
        script = short_script(125)
        self.write('outputs/long/script.md', script)
        value = self.run_operation({'operation': 'script.run', 'mode': 'validate',
                                    'scriptPath': 'outputs/long/script.md',
                                    'targetSeconds': 600})
        self.assertEqual(value['mode'], 'long')
        self.assertEqual(value['rhythmBreaks']['cadenceSeconds'], 90)
        self.assertEqual(value['rhythmBreaks']['required'], 6)
        self.assertEqual(value['rhythmBreaks']['count'], 4)
        self.assertFalse(value['required']['hook'])
        self.assertEqual(value['hook']['stages'], [])
        self.assertTrue(any('节奏中断' in item for item in value['advisories']))

    def test_validate_rejects_bad_inputs(self):
        self.write('outputs/guard/script.md', short_script(125))
        base = {'operation': 'script.run', 'mode': 'validate',
                'scriptPath': 'outputs/guard/script.md', 'targetSeconds': 30}
        for request in [
            {key: item for key, item in base.items() if key != 'scriptPath'},
            {**base, 'scriptPath': 'outputs/guard/missing.md'},
            {**base, 'scriptPath': '../outside.md'},
            {**base, 'scriptPath': 'outputs/guard/script.png'},
            {key: item for key, item in base.items() if key != 'targetSeconds'},
            {**base, 'targetSeconds': 3},
            {**base, 'narrationPath': 'outputs/guard/missing.txt'},
            {**base, 'narrationPath': 'outputs/guard/script.png'},
            {**base, 'topic': 'not-accepted-here'},
            {**base, 'keyPoints': 'not-accepted-here'},
            {**base, 'unknown': 1},
        ]:
            with self.subTest(request=request):
                self.run_operation(request, ok=False)

    def test_execute_requires_a_known_mode_and_the_skill_source_is_untouched(self):
        before = sha(SKILL_DOCUMENT)
        for request in [{}, {'operation': 'script.run'}, {'operation': 'script.run', 'mode': 'make'}]:
            with self.subTest(request=request):
                self.run_operation(request, ok=False)
        self.assertEqual(sha(SKILL_DOCUMENT), before)
        self.assertEqual(content_skills.execute(
            self.paths, {'operation': 'skills.get', 'name': 'video-script'}
        )['entry']['sha256'], 'sha256:' + SKILL_SHA256)


if __name__ == '__main__':
    unittest.main()
