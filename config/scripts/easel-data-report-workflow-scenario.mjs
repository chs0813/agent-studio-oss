import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const dataReportTaskInput =
  '分析三份相同销售数据CSV/JSON/XLSX，复用原统计，输出离线HTML；CSV同时输出原长PNG。销量合计60、均值20、金额合计600，所有数字从实际统计提取。'
const rows = [
  { 日期: '2026-10-01', 销量: 10, 金额: 100, 区域: '华东' },
  { 日期: '2026-10-02', 销量: 20, 金额: 200, 区域: '华北' },
  { 日期: '2026-10-03', 销量: 30, 金额: 300, 区域: '华东' }
]
const inputs = new Map()
const script = String.raw`import hashlib,json,os,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'data-report-input.json').read_text())
if sys.argv[1]=='prepare':
 request={'operation':'skills.prepare','name':'data-report','input':config['input']}
 response=subprocess.run([config['python'],'-B',config['bridge'],'--workspace',str(workspace)],input=json.dumps(request),text=True,capture_output=True)
 if response.returncode: raise ValueError(response.stderr)
 (workspace/'data-report-task.md').write_text(json.loads(response.stdout)['value']['prompt'])
 print('Prepared full original report skill and both scripts')
elif sys.argv[1]=='finish':
 results=json.loads((workspace/'module-result.json').read_text())['exports']
 if len(results)!=6: raise ValueError('Six real native calls required')
 for result in results:
  value=result['value']
  if value['overview']['numeric_stats']['销量']['sum']!=60: raise ValueError('Actual sales sum mismatch')
  for file in value['files']:
   body=(workspace/file['path']).read_bytes()
   if file['byteLength']!=len(body) or file['sha256']!='sha256:'+hashlib.sha256(body).hexdigest(): raise ValueError('Export bytes mismatch')
 print('Verified six original analysis/report results and four actual offline exports')
else: raise ValueError('Use prepare or finish')
`

export const dataReportScenario = {
  name: 'data-report',
  prepare(workspace) {
    writeFileSync(
      join(workspace, 'sales.csv'),
      '日期,销量,金额,区域\n2026-10-01,10,100,华东\n2026-10-02,20,200,华北\n2026-10-03,30,300,华东\n'
    )
    writeFileSync(join(workspace, 'sales.json'), JSON.stringify(rows))
    execFileSync(process.env.ORCA_MEDIA_PYTHON || 'python3', [
      '-c',
      'import pandas as pd,json,sys; pd.DataFrame(json.loads(sys.argv[1])).to_excel(sys.argv[2],index=False)',
      JSON.stringify(rows),
      join(workspace, 'sales.xlsx')
    ])
    const requests = ['csv', 'json', 'xlsx'].flatMap((extension) => [
      { mode: 'analyze', inputPath: `sales.${extension}` },
      {
        mode: 'report',
        inputPath: `sales.${extension}`,
        outputPath: `outputs/数据报告验收/${extension}.html`,
        title: '真实销售报告',
        png: extension === 'csv',
        insights: ['销量合计60', '金额合计600', '华东销量40']
      }
    ])
    writeFileSync(join(workspace, 'data-report-task.py'), script)
    writeFileSync(
      join(workspace, 'data-report-input.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        input: dataReportTaskInput,
        requests
      })
    )
    inputs.set(
      workspace,
      new Map(
        [
          'sales.csv',
          'sales.json',
          'sales.xlsx',
          'data-report-task.py',
          'data-report-input.json'
        ].map((name) => [name, hash(readFileSync(join(workspace, name)))])
      )
    )
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'data-report-task.py'))}`
    return [
      '实际执行原data-report技能；复用现有运行时，不安装依赖、不新建Agent、不发布、不修改helper/config/数据/input.png。',
      `执行 ${command} prepare，完整阅读data-report-task.md及data-report-input.json。`,
      dataReportTaskInput,
      '按requests顺序实际调用六次easel_data_report，参数与列表完全一致。不传operation、工作区或身份。禁止通过shell/CLI绕过该工具进行分析或导出。',
      '检查真实工具返回，将六个完整JSON按顺序存为module-result.json：{"exports":[第一个完整返回,...,第六个完整返回]}。缺依赖准确报告，不编造数字或文件。',
      `执行 ${command} finish。最后使用Markdown链接引用三份HTML、CSV的PNG和module-result.json，说明报告离线可读。`
    ].join('\n')
  },
  verify(workspace) {
    for (const [name, digest] of inputs.get(workspace)) {
      assert.equal(hash(readFileSync(join(workspace, name))), digest)
    }
    const results = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
    const requests = JSON.parse(
      readFileSync(join(workspace, 'data-report-input.json'), 'utf8')
    ).requests
    assert.equal(results.length, 6)
    results.forEach((result, index) => {
      const value = result.value
      assert.equal(value?.kind, 'data_report')
      assert.equal(value.mode, requests[index].mode)
      assert.equal(value.inputPath, requests[index].inputPath)
      assert.equal(
        value.inputSha256,
        `sha256:${hash(readFileSync(join(workspace, value.inputPath)))}`
      )
      assert.equal(value.overview.numeric_stats['销量'].sum, 60)
      assert.equal(value.overview.numeric_stats['销量'].mean, 20)
      assert.equal(value.overview.numeric_stats['金额'].median, 200)
      assert.equal(value.requiresNetwork, false)
      assert.equal(value.chartCount, value.mode === 'report' ? 3 : 0)
      assert('skills/data-report/scripts/report.py' in result.sourceHashes)
    })
    const artifacts = results.flatMap((result) =>
      result.value.files.map((file) => {
        const bytes = readFileSync(join(workspace, file.path))
        assert.equal(file.sha256, `sha256:${hash(bytes)}`)
        assert.equal(file.byteLength, bytes.length)
        if (file.mediaType === 'text/html') {
          const html = bytes.toString()
          assert.equal((html.match(/data:image\/png;base64,/g) || []).length, 3)
          assert(html.includes('华东销量40'))
          assert(!html.includes('<script'))
        }
        return { path: file.path, sha256: hash(bytes), mediaType: file.mediaType }
      })
    )
    assert.equal(artifacts.length, 4)
    artifacts.push({
      path: 'module-result.json',
      sha256: hash(readFileSync(join(workspace, 'module-result.json'))),
      mediaType: 'application/json'
    })
    const audit = readFileSync(
      join(dirname(workspace), 'user-data', 'plugins-data', 'audit.log'),
      'utf8'
    )
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (entry) =>
          entry.actor === 'plugin:agent-studio.easel' &&
          entry.method === 'content.write' &&
          entry.summary === 'operation=data-report.run' &&
          entry.outcome === 'ok'
      )
    assert.equal(audit.length, 6)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      hostDataReportCalls: audit,
      caseCount: 6
    }
  }
}
