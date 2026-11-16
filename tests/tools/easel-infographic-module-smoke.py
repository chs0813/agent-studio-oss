"""Real original static SVG and four GIF modes through the shared workspace facade."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
PYTHON = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
DSL = 'infographic sequence-timeline-simple\ndata\n  title 内容生产流程\n  sequences\n    - label 调研\n      desc 明确受众\n    - label 创作\n      desc 完整内容\n    - label 复盘\n      desc 实际数据\n'
DATA = {
    'bar-race': {'title': '账号增长', 'times': ['一月', '二月'], 'series': {'甲': [10, 30], '乙': [20, 25]}},
    'count-up': {'title': '内容成果', 'items': [{'label': '阅读', 'value': 299, 'suffix': '次'}]},
    'progress': {'label': '完成进度', 'value': 70, 'max': 100},
    'line-grow': {'title': '实际趋势', 'x': ['一月', '二月', '三月'], 'series': {'阅读': [10, 25, 40]}}
}


class InfographicSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='agent-studio-infographic-cli-')
        self.workspace = Path(self.temp.name).resolve()
        (self.workspace / 'outline.dsl').write_text(DSL)
        for chart, data in DATA.items():
            (self.workspace / (chart + '.json')).write_text(json.dumps(data, ensure_ascii=False))

    def tearDown(self):
        self.temp.cleanup()

    def call(self, fail=False, no_site=False, **fields):
        args = [PYTHON, '-B'] + (['-S'] if no_site else [])
        if os.environ.get('ORCA_EASEL_TRACE_COUNTS'):
            args += [str(ROOT / 'tests/tools/easel-cli-trace.py')]
        args += [str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)]
        request = {'operation': 'infographic.render', 'mode': 'static', 'inputPath': 'outline.dsl',
                   'outputPath': 'outputs/内容流程/infographic.html', **fields}
        result = subprocess.run(args, input=json.dumps(request), text=True, capture_output=True, timeout=65,
                                env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'})
        self.assertEqual(result.returncode, 2 if fail else 0, result.stderr)
        return result.stderr if fail else json.loads(result.stdout)

    def assert_files(self, result):
        value = result['value']
        self.assertEqual(value['kind'], 'infographic_export')
        for f in value['files']:
            p = self.workspace / f['path']
            self.assertEqual(f['sha256'], 'sha256:' + hashlib.sha256(p.read_bytes()).hexdigest())
            self.assertEqual(f['byteLength'], p.stat().st_size)
        return value

    def test_static_html_without_optional_dependencies_and_safe_data(self):
        self.workspace.joinpath('outline.dsl').write_text(DSL + '  desc ` ${alert(1)} </SCRIPT><script>alert(2)</script>\n')
        value = self.assert_files(self.call(no_site=True, title='<标题>'))
        document = (self.workspace / value['files'][0]['path']).read_text()
        self.assertIn('@antv/infographic@latest/dist/infographic.min.js', document)
        self.assertIn('toDataURL', document)
        self.assertIn('导出 SVG', document)
        self.assertIn('&lt;标题&gt;', document)
        self.assertNotIn('</SCRIPT><script>', document)
        self.assertIn('Content-Security-Policy', document)
        self.assertTrue(value['requiresNetwork'])

    def test_static_real_svg_keeps_all_chinese_labels(self):
        value = self.assert_files(self.call(svg=True))
        self.assertEqual([f['mediaType'] for f in value['files']], ['text/html', 'image/svg+xml'])
        svg = (self.workspace / value['files'][1]['path']).read_text()
        for word in ['内容生产流程', '调研', '明确受众', '创作', '完整内容', '复盘', '实际数据']:
            self.assertIn(word, svg)
        self.assertIn('<svg', svg)

    def test_every_original_gif_mode_has_actual_changing_frames(self):
        from PIL import Image
        for chart in DATA:
            for style in (['ring', 'bar'] if chart == 'progress' else ['ring']):
                with self.subTest(chart=chart, style=style):
                    value = self.assert_files(self.call(mode='gif', chart=chart, inputPath=chart+'.json',
                        outputPath='outputs/动画图表/'+chart+'-'+style+'.gif', style=style, width=400, fps=5, duration=0.6))
                    self.assertFalse(value['requiresNetwork'])
                    self.assertEqual(value['files'][0]['mediaType'], 'image/gif')
                    with Image.open(self.workspace / value['files'][0]['path']) as image:
                        self.assertGreaterEqual(image.n_frames, 2)
                        self.assertEqual(image.width, 400)
                        first = image.convert('RGB').tobytes()
                        image.seek(image.n_frames - 1)
                        self.assertNotEqual(first, image.convert('RGB').tobytes())
                        self.assertEqual(value['animation']['frames'], image.n_frames)

    def test_outputs_never_overwrite_existing_html_or_svg_or_gif(self):
        output = self.workspace / 'outputs/内容流程'
        output.mkdir(parents=True)
        for suffix in ['html', 'svg']:
            p = output / ('infographic.' + suffix)
            p.write_bytes(b'user content')
            self.assertIn('exists', self.call(fail=True, svg=True))
            self.assertEqual(p.read_bytes(), b'user content')
            p.unlink()
        gif = output / 'chart.gif'
        gif.write_bytes(b'user gif')
        self.assertIn('exists', self.call(fail=True, mode='gif', chart='count-up', inputPath='count-up.json', outputPath='outputs/内容流程/chart.gif'))
        self.assertEqual(gif.read_bytes(), b'user gif')

    def test_original_gif_custom_dimensions_title_and_top_n(self):
        value = self.assert_files(self.call(mode='gif', chart='bar-race', inputPath='bar-race.json',
            outputPath='outputs/增长验收/chart.gif', width=600, height=360, title='实际增长', topN=1, fps=5, duration=0.6))
        self.assertEqual([value['animation']['width'], value['animation']['height']], [600, 360])

    def test_invalid_static_template_cannot_publish_html_or_svg(self):
        (self.workspace / 'outline.dsl').write_text('infographic unknown-template-that-does-not-exist\ndata\n  title 无效模板\n')
        self.call(fail=True, svg=True)
        self.assertFalse((self.workspace / 'outputs/内容流程/infographic.html').exists())
        self.assertFalse((self.workspace / 'outputs/内容流程/infographic.svg').exists())

    def test_missing_renderer_does_not_publish_partial_static_or_gif(self):
        self.call(fail=True, no_site=True, svg=True)
        self.assertFalse((self.workspace / 'outputs/内容流程/infographic.html').exists())
        self.call(fail=True, no_site=True, mode='gif', chart='count-up', inputPath='count-up.json', outputPath='outputs/内容流程/chart.gif')
        self.assertFalse((self.workspace / 'outputs/内容流程/chart.gif').exists())

    def test_invalid_requests_fail_before_publication(self):
        cases = [{'inputPath':'../outside.dsl'}, {'outputPath':'../outside.html'}, {'outputPath':'.easel-studio/export.html'},
                 {'inputPath':'missing.dsl'}, {'svg':'yes'}, {'width':True}, {'width':9999}, {'mode':'video'},
                 {'mode':'gif','chart':'arbitrary'}, {'mode':'gif','chart':'count-up','inputPath':'count-up.json','fps':0},
                 {'mode':'gif','chart':'count-up','inputPath':'count-up.json','duration':999}]
        for fields in cases:
            with self.subTest(fields=fields):
                self.call(fail=True, **fields)
        self.assertFalse((self.workspace / 'outputs/内容流程/infographic.html').exists())

    def test_malformed_dsl_and_data_return_explainable_failures(self):
        (self.workspace / 'outline.dsl').write_text('not infographic syntax')
        self.call(fail=True)
        for data in ['[]', '{broken', '{"value":NaN}', '{"value":"invalid"}']:
            (self.workspace / 'count-up.json').write_text(data)
            self.call(fail=True, mode='gif', chart='count-up', inputPath='count-up.json', outputPath='outputs/内容流程/chart.gif', width=400, fps=5, duration=0.6)
        self.assertFalse((self.workspace / 'outputs/内容流程/chart.gif').exists())


if __name__ == '__main__':
    unittest.main()
