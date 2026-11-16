import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const charts = [
  {
    type: 'line',
    data: [
      { time: 'Day 1', value: 10 },
      { time: 'Day 2', value: 14 }
    ]
  },
  {
    type: 'bar',
    data: [
      { category: 'Drafts', value: 10 },
      { category: 'Ready', value: 7 }
    ]
  },
  {
    type: 'sankey',
    data: [
      { source: 'Ideas', target: 'Drafts', value: 10 },
      { source: 'Drafts', target: 'Ready', value: 7 }
    ]
  },
  {
    type: 'dual-axes',
    categories: ['Day 1', 'Day 2'],
    series: [
      { type: 'column', data: [10, 14], axisYTitle: 'Drafts' },
      { type: 'line', data: [0.2, 0.3], axisYTitle: 'Rate' }
    ]
  }
]
function request(workspace, script, input) {
  const result = spawnSync(
    process.env.ORCA_MEDIA_PYTHON || 'python3',
    ['-B', join(modules, script), '--workspace', workspace],
    {
      input: JSON.stringify(input),
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 2 * 1024 * 1024
    }
  )
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return JSON.parse(result.stdout)
}
function plan(workspace) {
  const value = JSON.parse(readFileSync(join(workspace, 'chart-plan.json'), 'utf8'))
  for (const input of value.inputs) {
    assert.equal(sha(readFileSync(join(workspace, input.path))), input.sha256)
  }
  assert.equal(
    sha(readFileSync(join(modules, 'vendor/skills/chart-visualization/SKILL.md'))),
    value.skillSha256
  )
  return value
}
export const chartsScenario = {
  name: 'charts',
  prepare(workspace) {
    mkdirSync(join(workspace, 'data'), { recursive: true })
    const inputs = charts.map((chart) => {
      const path = `data/${chart.type}.json`
      writeFileSync(join(workspace, path), JSON.stringify({ ...chart, width: 600, height: 400 }))
      return { path, sha256: sha(readFileSync(join(workspace, path))) }
    })
    const prepared = request(workspace, 'content_bridge.py', {
      operation: 'skills.prepare',
      name: 'chart-visualization',
      input:
        '实际生成 line、bar、sankey、dual-axes 四类图表，使用 data 中的隔离数据；保存 PNG、回执和原生工具完整返回。数据允许发送原 AntV 服务，无平台发布。'
    })
    writeFileSync(join(workspace, 'chart-task.md'), prepared.value.prompt)
    writeFileSync(
      join(workspace, 'chart-plan.json'),
      JSON.stringify({
        inputs,
        skillSha256: sha(readFileSync(join(modules, 'vendor/skills/chart-visualization/SKILL.md'))),
        requests: charts.map(({ type }) => ({
          inputPath: `data/${type}.json`,
          outputPath: `outputs/${type}.png`
        }))
      })
    )
  },
  prompt(workspace) {
    return [
      `在 ${workspace} 完整阅读 chart-task.md 和 chart-plan.json，复用原图表技能与当前原生工具。`,
      '按 plan.requests 顺序实际调用四次 easel_chart_render，只传 inputPath/outputPath；不传 operation/身份/工作区。图表数据为隔离合成数据，允许发送 AntV 原在线服务。',
      '禁止 shell/CLI 绕过原生图表工具、重写算法、手绘或复制图片、伪造工具返回和哈希。不修改输入、plan、task 或原技能；不新建 Agent、不安装包、不发布、不改全局配置。',
      '将四次实际工具完整 JSON 原样按序保存 outputs/module-result.json，结构 {"results":[完整返回,...]}。注意返回是含 value 的公共信封。失败立即如实说明，不补假产物。',
      '逐项检查实际返回；最后用 Markdown 链接引用四张 PNG、四个 .chart.json 回执和 outputs/module-result.json。说明这些是发布前素材，没有对外发布。'
    ].join('\n')
  },
  verify(workspace) {
    const expected = plan(workspace)
    const results = JSON.parse(
      readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8')
    ).results
    assert.equal(results.length, charts.length)
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(({ operation }) => operation === 'charts.render')
    assert.equal(calls.length, charts.length)
    const artifacts = []
    results.forEach((result, index) => {
      const value = result.value
      assert.equal(result.module, 'easel.content')
      assert.equal(value.kind, 'chart_export')
      assert.equal(value.chartType, charts[index].type)
      assert.equal(value.inputPath, expected.requests[index].inputPath)
      assert.deepEqual(value, calls[index].chartResult)
      assert.equal(value.inputSha256, `sha256:${expected.inputs[index].sha256}`)
      assert.equal(value.sourceSkillSha256, `sha256:${expected.skillSha256}`)
      assert.equal(value.backend, 'antv-gpt-vis')
      assert.equal(value.requiresNetwork, true)
      assert(value.width > 0 && value.height > 0)
      assert.equal(value.files.length, 2)
      assert.deepEqual(
        value.files.map(({ path }) => path),
        [
          expected.requests[index].outputPath,
          expected.requests[index].outputPath.replace(/\.png$/i, '.chart.json')
        ]
      )
      for (const file of value.files) {
        const bytes = readFileSync(join(workspace, file.path))
        assert.equal(file.byteLength, bytes.length)
        assert.equal(file.sha256, `sha256:${sha(bytes)}`)
        if (file.mediaType === 'image/png') {
          assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
        }
        artifacts.push({
          path: file.path,
          bytes: bytes.length,
          sha256: sha(bytes),
          mediaType: file.mediaType
        })
      }
    })
    const metadataPath = 'outputs/module-result.json'
    const bytes = readFileSync(join(workspace, metadataPath))
    artifacts.push({
      path: metadataPath,
      bytes: bytes.length,
      sha256: sha(bytes),
      mediaType: 'application/json'
    })
    return {
      recipe: 'charts',
      metadataPath,
      generatedSha256: artifacts[0].sha256,
      artifacts,
      sourceSkillSha256: expected.skillSha256,
      nativeChartCalls: calls.length,
      chartTypes: charts.map(({ type }) => type)
    }
  },
  readPersisted(workspace) {
    plan(workspace)
    const results = JSON.parse(
      readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8')
    ).results
    for (const { value } of results) {
      const image = value.files.find(({ mediaType }) => mediaType === 'image/png')
      assert(image)
      const fresh = request(workspace, 'image_bridge.py', {
        operation: 'info',
        inputPath: image.path
      })
      assert.equal(fresh.sha256, image.sha256)
      assert.equal(fresh.byteLength, image.byteLength)
      assert.equal(fresh.width, value.width)
      assert.equal(fresh.height, value.height)
      assert.equal(fresh.format, 'PNG')
    }
    return {
      freshHostReads: results.length,
      artifactsUnchanged: true,
      chartGenerationReplayed: false
    }
  }
}
