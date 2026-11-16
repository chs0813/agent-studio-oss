import { afterEach, expect, it, vi } from 'vitest'
import {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { assetarchiveScenario } from './easel-assetarchive-workflow-scenario.mjs'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'
import { parseEaselAssetNativeRequest } from '../../src/main/media/easel-assets-native-tool'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
  vi.unstubAllEnvs()
})
it('checks real public archive values and rejects changed source bytes before natural acceptance', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-archive-scenario-'))
  const source = join(workspace, 'inputs')
  mkdirSync(source)
  writeFileSync(join(source, 'style.md'), '摄影课可借三脚架；明确标注的协议测试素材。')
  writeFileSync(join(source, 'reused.md'), '摄影脚本可复用三脚架。')
  vi.stubEnv('ORCA_N8N_EASEL_ASSETS_SOURCE', source)
  assetarchiveScenario.prepare(workspace)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => [],
    retainedAssetPaths: () => [] // Protocol fixture, not live retained-reference evidence.
  })
  const call = async (args: unknown) => {
    const request = parseEaselAssetNativeRequest(args)
    const result = await content.execute(request)
    const path = join(workspace, 'easel-host-tools.jsonl')
    appendFileSync(path, `${JSON.stringify({ operation: request.operation })}\n`)
    return result.value
  }
  const scanResult = await call({ action: 'scan' })
  if (scanResult.kind !== 'assets') {
    throw new Error('Asset list expected')
  }
  for (const item of scanResult.items) {
    await call({ action: 'tag', id: item.id, add: ['摄影', '可复用'] })
  }
  const previewResult = await call({ action: 'archive', path: 'drafts' })
  if (previewResult.kind !== 'asset_archive') {
    throw new Error('Archive preview expected')
  }
  const applyResult = await call({
    action: 'archive',
    path: 'drafts',
    apply: true,
    expectedPlanHash: previewResult.planHash
  })
  const listResult = await call({ action: 'list' })
  const afterResult = await call({ action: 'archive', path: 'drafts' })
  writeFileSync(
    join(workspace, 'outputs/module-result.json'),
    JSON.stringify({
      scanResult,
      previewResult,
      applyResult,
      listResult,
      afterResult
    })
  )
  writeFileSync(
    join(workspace, 'outputs/archive.md'),
    '协议测试，不能充当自然岗位证据。摄影与三脚架归档，原路径保留、别名保护。'.repeat(10)
  )
  const evidence = assetarchiveScenario.verify(workspace)
  expect(evidence.moved).toBe(1)
  expect(evidence.preservedAlias).toBe(true)
  expect(evidence.generatedSha256).toMatch(/^[a-f0-9]{64}$/)
  expect(
    JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8')).applyResult
      .moved
  ).toBe(1)
  writeFileSync(join(workspace, 'outputs/drafts/xhs-note-20261011.md'), 'Changed')
  expect(() => assetarchiveScenario.verify(workspace)).toThrow()
})
