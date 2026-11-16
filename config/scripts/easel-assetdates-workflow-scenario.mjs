import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const materials = [
  ['style.md', 'outputs/xhs-note-20261010.md'],
  ['reused.md', 'outputs/weibo-script-20261011.md'],
  ['style.md', 'outputs/xhs-note-20261012.md']
]
export const assetdatesScenario = {
  name: 'assetdates',
  prepare(workspace) {
    const source = process.env.ORCA_N8N_EASEL_ASSETS_SOURCE
    assert(source, 'Use verified prior business materials')
    mkdirSync(join(workspace, 'outputs'), { recursive: true })
    const inputs = materials.map(([name, path]) => {
      writeFileSync(join(workspace, path), readFileSync(join(source, name)), { flag: 'wx' })
      return { path, sha256: sha(join(workspace, path)) }
    })
    writeFileSync(join(workspace, 'source-before.json'), JSON.stringify(inputs))
    const response = spawnSync(
      process.env.ORCA_MEDIA_PYTHON ?? 'python3',
      [
        '-S',
        resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        '--workspace',
        workspace,
        '--request',
        JSON.stringify({
          operation: 'skills.prepare',
          name: 'asset-manager',
          input:
            '复用既有摄影素材，核对日期范围、平台及标签组合检索和统计；只读回查，不归档、删除或发布。'
        })
      ],
      { encoding: 'utf8' }
    )
    assert.equal(response.status, 0, response.stderr)
    const task = JSON.parse(response.stdout).value
    assert.equal(task.kind, 'skill_task')
    writeFileSync(join(workspace, 'original-skill-task.md'), task.prompt)
    writeFileSync(join(workspace, 'original-skill-task.json'), JSON.stringify(task))
  },
  prompt(workspace) {
    return [
      `工作区 ${workspace}；先完整阅读 original-skill-task.md。复用原 asset-manager；不移动、删除、发布、通知、改模型或Agent配置。`,
      '三份文案都是前批实际业务产物的隔离副本，文件名日期用于检索，不是假称已经在这些日期发布。',
      '必须使用原生 easel_assets。action=scan 得scanResult；给12日小红书文案id添加["摄影","可复用"]。',
      'action=list,since="2026-10-11",until="2026-10-11" 得exactResult；应只命中11日微博文案。',
      'action=search,since="2026-10-11" 得sinceResult；action=list,until="2026-10-11" 得untilResult，各命中两份。',
      'action=search,query="三脚架",platform="xiaohongshu",date="2026-10",since="2026-10-11",until="2026-10-12",tags=["摄影","可复用"] 得combinedResult，应只命中12日小红书文案。',
      'action=report,since="2026-10-11",until="2026-10-12" 得reportResult；action=list,since="2026-10-12",until="2026-10-10" 得reverseResult，按原规则应为空。',
      '把真实工具完整value保存outputs/module-result.json，字段scanResult/exactResult/sinceResult/untilResult/combinedResult/reportResult/reverseResult；skillSha256 从original-skill-task.json复制，不手写索引或伪造结果。',
      '用Python -c或已有写文件能力，不能使用heredoc或请求沙箱外执行。',
      '写outputs/date-selection.md，至少200字，说明摄影/三脚架材料的实际选取、含两端/单边/组合/反向规则，列平台、日期、标签和路径；明确文件名日期来自隔离副本、未发布。',
      '最终链接outputs/date-selection.md及outputs/module-result.json，不能把原素材当成新产物交付。'
    ].join('\n')
  },
  verify(workspace) {
    const inputs = JSON.parse(readFileSync(join(workspace, 'source-before.json'), 'utf8'))
    for (const input of inputs) {
      assert.equal(sha(join(workspace, input.path)), input.sha256)
    }
    const result = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const task = JSON.parse(readFileSync(join(workspace, 'original-skill-task.json'), 'utf8'))
    assert.equal(result.skillSha256, task.skillSha256)
    assert.equal(result.scanResult.total, 3)
    assert.deepEqual(
      result.exactResult.items.map((item) => item.date),
      ['2026-10-11']
    )
    assert.deepEqual(result.sinceResult.items.map((item) => item.date).sort(), [
      '2026-10-11',
      '2026-10-12'
    ])
    assert.deepEqual(result.untilResult.items.map((item) => item.date).sort(), [
      '2026-10-10',
      '2026-10-11'
    ])
    assert.equal(result.combinedResult.total, 1)
    const chosen = result.combinedResult.items[0]
    assert.equal(chosen.date, '2026-10-12')
    assert.equal(chosen.platform, 'xiaohongshu')
    assert.deepEqual(chosen.tags, ['可复用', '摄影'])
    assert.equal(chosen.sha256, `sha256:${sha(join(workspace, chosen.path))}`)
    assert.equal(result.reportResult.total, 2)
    assert.deepEqual(result.reportResult.types, { script: 1, note: 1 })
    assert.deepEqual(result.reportResult.dates, { '2026-10-11': 1, '2026-10-12': 1 })
    assert.equal(result.reverseResult.total, 0)
    const report = readFileSync(join(workspace, 'outputs/date-selection.md'), 'utf8')
    assert(report.length >= 200 && report.includes('三脚架') && report.includes('摄影'))
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert(calls.some((call) => call.operation === 'assets.report'))
    return {
      generatedSha256: sha(join(workspace, 'outputs/date-selection.md')),
      recipe: 'assetdates',
      artifacts: [
        {
          path: 'outputs/date-selection.md',
          sha256: sha(join(workspace, 'outputs/date-selection.md'))
        }
      ],
      metadataPath: 'outputs/module-result.json',
      originalInputs: inputs,
      skillSha256: task.skillSha256,
      fullOriginalInstructionsPrepared: true,
      dateRangeMatched: true,
      externalPublished: false
    }
  }
}
