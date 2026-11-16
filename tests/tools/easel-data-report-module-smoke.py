"""Original report analysis, offline HTML and long PNG through the workspace facade."""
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
ROWS = [
    {'日期': '2026-10-01', '销量': 10, '金额': 100, '区域': '华东'},
    {'日期': '2026-10-02', '销量': 20, '金额': 200, '区域': '华北'},
    {'日期': '2026-10-03', '销量': 30, '金额': 300, '区域': '华东'}
]


class ReportSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.workspace = Path(self.temporary.name)
        (self.workspace / 'sales.csv').write_text('日期,销量,金额,区域\n2026-10-01,10,100,华东\n2026-10-02,20,200,华北\n2026-10-03,30,300,华东\n')
        (self.workspace / 'sales.json').write_text(json.dumps(ROWS, ensure_ascii=False))

    def call(self, mode='analyze', source='sales.csv', **options):
        return subprocess.run([PYTHON, str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)],
            input=json.dumps({'operation': 'data-report.run', 'mode': mode, 'inputPath': source, **options}),
            text=True, capture_output=True, timeout=90)

    def value(self, response):
        self.assertEqual(response.returncode, 0, response.stderr)
        body = json.loads(response.stdout)
        self.assertIn('skills/data-report/scripts/report.py', body['sourceHashes'])
        result = body['value']
        self.assertEqual(result['kind'], 'data_report')
        for file in result['files']:
            path = self.workspace / file['path']
            self.assertEqual(file['sha256'], 'sha256:' + hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(file['byteLength'], path.stat().st_size)
        return result

    def check_numbers(self, result):
        self.assertEqual(result['overview']['shape'], {'rows': 3, 'cols': 4})
        self.assertEqual(result['overview']['numeric_stats']['销量']['sum'], 60)
        self.assertEqual(result['overview']['numeric_stats']['销量']['mean'], 20)
        self.assertEqual(result['overview']['numeric_stats']['金额']['median'], 200)
        self.assertEqual(result['inputSha256'], 'sha256:' + hashlib.sha256((self.workspace / result['inputPath']).read_bytes()).hexdigest())
        self.assertFalse(result['requiresNetwork'])

    def test_csv_and_json_analyze_and_report(self):
        for extension in ['csv', 'json']:
            with self.subTest(extension=extension):
                self.check_numbers(self.value(self.call(source='sales.' + extension)))
                result = self.value(self.call('report', 'sales.' + extension, outputPath='out/' + extension + '.html', title='真实数据报告'))
                self.check_numbers(result)
                self.assertEqual(result['chartCount'], 3)
                self.assertEqual(result['kpis'][0]['value'], '60')
                html = (self.workspace / result['files'][0]['path']).read_text()
                self.assertIn('data:image/png;base64,', html)
                self.assertNotIn('<script', html)
                self.assertNotIn('src="http', html)
                self.assertIn('华北', html)

    def test_xlsx(self):
        create = subprocess.run([PYTHON, '-c', 'import pandas as pd,sys,json; pd.DataFrame(json.loads(sys.argv[1])).to_excel(sys.argv[2],index=False)', json.dumps(ROWS), str(self.workspace / 'sales.xlsx')], capture_output=True, text=True)
        self.assertEqual(create.returncode, 0, create.stderr)
        self.check_numbers(self.value(self.call(source='sales.xlsx')))
        self.check_numbers(self.value(self.call('report', 'sales.xlsx', outputPath='out/excel.html')))

    def test_long_png_and_escaped_insights(self):
        result = self.value(self.call('report', outputPath='out/social.html', png=True,
            insights=['销量合计60', '金额合计600', '<script>不能执行</script>'], mainColor='#123456'))
        self.assertEqual([f['mediaType'] for f in result['files']], ['text/html', 'image/png'])
        self.assertIn(':root{--main:#123456;}', (self.workspace / 'out/social.html').read_text())
        self.assertIn('&lt;script&gt;', (self.workspace / 'out/social.html').read_text())
        image = subprocess.run([PYTHON, '-c', 'from PIL import Image; import sys,json; im=Image.open(sys.argv[1]); print(json.dumps(im.size))', str(self.workspace / 'out/social.png')], capture_output=True, text=True)
        width, height = json.loads(image.stdout)
        self.assertEqual(width, 2160)
        self.assertGreater(height, 1440)

    def test_table_only(self):
        (self.workspace / 'text.csv').write_text('姓名,城市\n甲,上海\n乙,北京\n')
        result = self.value(self.call('report', 'text.csv', outputPath='table.html'))
        self.assertEqual(result['chartCount'], 0)
        self.assertEqual(result['kpis'], [])
        self.assertIn('无数值列', (self.workspace / 'table.html').read_text())

    def test_no_overwrite_or_outside_paths(self):
        (self.workspace / 'keep.html').write_text('KEEP')
        for options in [{'outputPath': 'keep.html'}, {'outputPath': '../outside.html'}, {'outputPath': '.easel-studio/bad.html'}]:
            self.assertNotEqual(self.call('report', **options).returncode, 0)
        self.assertEqual((self.workspace / 'keep.html').read_text(), 'KEEP')
        self.assertNotEqual(self.call(source='../outside.csv').returncode, 0)

    def test_bad_inputs(self):
        (self.workspace / 'empty.csv').write_text('a,b\n')
        (self.workspace / 'bad.json').write_text('{')
        for source in ['missing.csv', 'empty.csv', 'bad.json']:
            self.assertNotEqual(self.call(source=source).returncode, 0)
        self.assertNotEqual(self.call('report', outputPath='bad.html', kpi=['不存在']).returncode, 0)

    def test_original_resources_and_skill_task(self):
        response = subprocess.run([PYTHON, '-S', str(MODULES / 'content_bridge.py'), '--workspace', str(self.workspace)], input=json.dumps({'operation': 'skills.prepare', 'name': 'data-report', 'input': '分析 sales.csv 并生成离线报告'}), text=True, capture_output=True)
        self.assertEqual(response.returncode, 0, response.stderr)
        task = json.loads(response.stdout)['value']
        self.assertIn('easel_data_report', task['prompt'])
        self.assertEqual({r['filename'] for r in task['references']}, {'scripts/report.py', 'skills/shared/scripts/render_card.py'})


if __name__ == '__main__':
    unittest.main()
