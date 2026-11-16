import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const infographicTaskInput =
  '按原infographic技能生成静态HTML与SVG，以及bar-race/count-up/progress环形及条形/line-grow五份GIF，保持全部中文和实际数据。复用原AntV模板和gif_chart.py。'
const dsl =
  'infographic sequence-timeline-simple\ndata\n  title 内容生产流程\n  sequences\n    - label 调研\n      desc 明确受众\n    - label 创作\n      desc 完整内容\n    - label 复盘\n      desc 实际数据\n'
const charts = [
  {
    chart: 'bar-race',
    style: 'ring',
    data: { title: '账号增长', times: ['一月', '二月'], series: { 甲: [10, 30], 乙: [20, 25] } }
  },
  {
    chart: 'count-up',
    style: 'ring',
    data: { title: '内容成果', items: [{ label: '阅读', value: 299, suffix: '次' }] }
  },
  { chart: 'progress', style: 'ring', data: { label: '完成进度', value: 70, max: 100 } },
  { chart: 'progress', style: 'bar', data: { label: '完成进度', value: 70, max: 100 } },
  {
    chart: 'line-grow',
    style: 'ring',
    data: { title: '实际趋势', x: ['一月', '二月', '三月'], series: { 阅读: [10, 25, 40] } }
  }
]
const inputs = new Map()
const script = String.raw`import hashlib,json,os,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'infographic-input.json').read_text())
def call(operation,**fields):
 result=subprocess.run([config['python'],'-B',config['bridge'],'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
 if result.returncode: raise ValueError(result.stderr.strip())
 return json.loads(result.stdout)
if sys.argv[1]=='prepare':
 call('profiles.create',name='infographic-editor')
 call('profiles.writeFile',name='infographic-editor',filename='style.md',content='保留全部中文与实际数据。静态图有三步流程，动画反映给定数值变化；不增加事实、不改变数据、不将缺字方块当成成功。')
 call('profiles.select',name='infographic-editor')
 task=call('skills.prepare',name='infographic',input=config['input'])
 (workspace/'infographic-task.md').write_text(task['value']['prompt'])
 print('Prepared full original infographic skill, references and profile')
elif sys.argv[1]=='finish':
 exports=json.loads((workspace/'module-result.json').read_text())['exports']
 if len(exports)!=len(config['requests']): raise ValueError('All six original mode requests required')
 for result,request in zip(exports,config['requests']):
  value=result['value']
  if value['kind']!='infographic_export' or value['mode']!=request['mode']: raise ValueError('Wrong result kind/mode')
  if value['inputSha256']!='sha256:'+hashlib.sha256((workspace/request['inputPath']).read_bytes()).hexdigest(): raise ValueError('Input proof differs')
  expected=['text/html','image/svg+xml'] if request['mode']=='static' else ['image/gif']
  if [f['mediaType'] for f in value['files']]!=expected: raise ValueError('Missing requested output')
  if value['requiresNetwork']!=(request['mode']=='static'): raise ValueError('Network semantics differ')
  for file in value['files']:
   data=(workspace/file['path']).read_bytes()
   if file['sha256']!='sha256:'+hashlib.sha256(data).hexdigest() or file['byteLength']!=len(data): raise ValueError('Actual bytes differ')
  if request['mode']=='gif' and value['animation']['frames']<2: raise ValueError('Not an animation')
 print('Verified actual static SVG and all five GIF outputs')
else: raise ValueError('Use prepare or finish')
`

export const infographicScenario = {
  name: 'infographic',
  prepare(workspace) {
    writeFileSync(join(workspace, 'outline.dsl'), dsl)
    const requests = [
      {
        mode: 'static',
        inputPath: 'outline.dsl',
        outputPath: 'outputs/信息图验收/infographic.html',
        svg: true
      }
    ]
    for (const chart of charts) {
      const name = `${chart.chart}-${chart.style}`
      writeFileSync(join(workspace, `${name}.json`), JSON.stringify(chart.data))
      requests.push({
        mode: 'gif',
        chart: chart.chart,
        style: chart.style,
        inputPath: `${name}.json`,
        outputPath: `outputs/信息图验收/${name}.gif`,
        width: 900,
        fps: 8,
        duration: 1
      })
    }
    writeFileSync(join(workspace, 'infographic-task.py'), script)
    writeFileSync(
      join(workspace, 'infographic-input.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        input: infographicTaskInput,
        requests
      })
    )
    inputs.set(
      workspace,
      new Map(
        [
          'outline.dsl',
          'infographic-task.py',
          'infographic-input.json',
          ...charts.map((c) => `${c.chart}-${c.style}.json`)
        ].map((name) => [name, hash(readFileSync(join(workspace, name)))])
      )
    )
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'infographic-task.py'))}`
    return [
      '实际执行原infographic技能两种模式。使用现有宿主运行时，不安装依赖、不新建Agent、不发布、不改helper/config/DSL/JSON/input.png。',
      `先执行 ${command} prepare，完整阅读infographic-task.md和infographic-input.json。`,
      infographicTaskInput,
      '按infographic-input.json.requests顺序，实际调用六次easel_infographic_render，参数与列表完全一致，不传operation、工作区或身份。',
      '每次检查真实返回，然后把六个工具返回的完整JSON按顺序存为module-result.json，格式为{"exports":[第一个完整返回,...,第六个完整返回]}。不编造、不只存value。工具失败准确报告，不换渲染器。',
      `执行 ${command} finish 核对实际字节、SHA和输入。最后用Markdown链接引用HTML、SVG、五个GIF和module-result.json，说明静态HTML需联网。`
    ].join('\n')
  },
  verify(workspace) {
    for (const [name, digest] of inputs.get(workspace)) {
      assert.equal(hash(readFileSync(join(workspace, name))), digest)
    }
    const results = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
    const requests = JSON.parse(
      readFileSync(join(workspace, 'infographic-input.json'), 'utf8')
    ).requests
    assert.equal(results.length, requests.length)
    results.forEach((result, index) => {
      assert.equal(
        result.value?.kind,
        'infographic_export',
        `Export ${index + 1}: ${result.error ?? 'missing result'}`
      )
      const request = requests[index]
      assert.equal(result.value.mode, request.mode)
      assert.equal(result.value.inputPath, request.inputPath)
      assert.equal(
        result.value.inputSha256,
        `sha256:${hash(readFileSync(join(workspace, request.inputPath)))}`
      )
      assert.equal(result.value.requiresNetwork, request.mode === 'static')
      assert.deepEqual(
        result.value.files.map((file) => file.mediaType),
        request.mode === 'static' ? ['text/html', 'image/svg+xml'] : ['image/gif']
      )
      if (request.mode === 'gif') {
        assert.equal(result.value.animation.width, request.width)
        assert(result.value.animation.frames > 1)
        assert(result.value.animation.durationMs > 0)
        assert.equal(result.value.animation.loop, 0)
      }
    })
    const artifacts = results.flatMap((result) =>
      result.value.files.map((file) => {
        const bytes = readFileSync(join(workspace, file.path))
        assert.equal(file.sha256, `sha256:${hash(bytes)}`)
        assert.equal(file.byteLength, bytes.length)
        assert(bytes.length > 500)
        return { path: file.path, sha256: hash(bytes), mediaType: file.mediaType }
      })
    )
    assert.deepEqual(
      artifacts.map((f) => f.mediaType),
      ['text/html', 'image/svg+xml', ...Array(5).fill('image/gif')]
    )
    const svg = readFileSync(join(workspace, artifacts[1].path), 'utf8')
    for (const label of [
      '内容生产流程',
      '调研',
      '明确受众',
      '创作',
      '完整内容',
      '复盘',
      '实际数据'
    ]) {
      assert(svg.includes(label))
    }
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
          entry.summary === 'operation=infographic.render' &&
          entry.outcome === 'ok'
      )
    assert.equal(audit.length, 6, 'All six exports must use the existing approved content facade')
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      hostInfographicCalls: audit,
      caseCount: 6
    }
  }
}
