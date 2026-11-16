import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { assetsScenario } from './easel-assets-workflow-scenario.mjs'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
  vi.unstubAllEnvs()
})
function prepare() {
  workspace = mkdtempSync(join(tmpdir(), 'studio-assets-scenario-contract-'))
  const source = join(workspace, 'inputs')
  mkdirSync(source)
  writeFileSync(join(source, 'style.md'), '摄影课可借三脚架；这是明确标注的协议测试素材。')
  writeFileSync(join(source, 'reused.md'), '摄影课模板可复用，三脚架可借。')
  vi.stubEnv('ORCA_N8N_EASEL_ASSETS_SOURCE', source)
  assetsScenario.prepare(workspace)
}
function call(request: unknown) {
  return JSON.parse(
    execFileSync(
      process.env.ORCA_MEDIA_PYTHON ?? 'python3',
      [
        '-S',
        'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py',
        '--workspace',
        workspace
      ],
      { input: JSON.stringify(request), encoding: 'utf8' }
    )
  ).value
}

it('rejects a changed prior business source before accepting any generated report', () => {
  prepare()
  writeFileSync(join(workspace, 'outputs/xhs-note-20261011.md'), '修改后的素材')
  expect(() => assetsScenario.verify(workspace)).toThrow()
})
it('uses actual shared records and the original raw-hash/multi-artifact producer contract', () => {
  prepare()
  const scanResult = call({ operation: 'assets.scan' })
  const tagResults = scanResult.items.map((entry: { id: string }) =>
    call({ operation: 'assets.tag', id: entry.id, add: ['摄影', '待选'] })
  )
  const finalTagResults = scanResult.items.map((entry: { id: string }) =>
    call({ operation: 'assets.tag', id: entry.id, add: ['可复用'], remove: ['待选'] })
  )
  const searchResult = call({
    operation: 'assets.search',
    query: '三脚架',
    platform: 'xiaohongshu',
    assetType: 'note',
    date: '2026-10',
    tags: ['摄影', '可复用']
  })
  const reportResult = call({ operation: 'assets.report' })
  for (const [name, result] of [
    ['search', searchResult],
    ['report', reportResult]
  ]) {
    writeFileSync(join(workspace, `outputs/${name}.json`), JSON.stringify(result))
  }
  writeFileSync(
    join(workspace, 'outputs/module-result.json'),
    JSON.stringify({
      scanResult,
      tagResults,
      finalTagResults,
      searchResult,
      reportResult
    })
  )
  writeFileSync(
    join(workspace, 'outputs/catalogue.md'),
    '这是协议测试报告，不能充当自然使用证据。摄影、三脚架、归档尚未迁入。xiaohongshu/weibo。'.repeat(
      8
    )
  )
  const evidence = assetsScenario.verify(workspace)
  expect(evidence.generatedSha256).toBe(
    createHash('sha256')
      .update(readFileSync(join(workspace, 'outputs/catalogue.md')))
      .digest('hex')
  )
  expect(evidence.artifacts).toHaveLength(3)
  for (const artifact of evidence.artifacts) {
    expect(artifact.sha256).toMatch(/^[a-f0-9]{64}$/)
  }
  expect(evidence.metadataPath).toBe('outputs/module-result.json')
  expect(evidence.physicalArchiveImplemented).toBe(false)
})
