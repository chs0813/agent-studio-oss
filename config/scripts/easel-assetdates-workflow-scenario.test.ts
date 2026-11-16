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
import { assetdatesScenario } from './easel-assetdates-workflow-scenario.mjs'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'
import { parseEaselAssetNativeRequest } from '../../src/main/media/easel-assets-native-tool'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
  vi.unstubAllEnvs()
})
it('prepares the full original skill and verifies actual public range values before natural acceptance', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-asset-dates-protocol-'))
  const source = join(workspace, 'inputs')
  mkdirSync(source)
  writeFileSync(join(source, 'style.md'), '摄影课可借三脚架；协议测试素材，不是自然执行证据。')
  writeFileSync(join(source, 'reused.md'), '摄影课脚本可复用三脚架。')
  vi.stubEnv('ORCA_N8N_EASEL_ASSETS_SOURCE', source)
  assetdatesScenario.prepare(workspace)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const call = async (args: unknown) => {
    const request = parseEaselAssetNativeRequest(args)
    const result = await content.execute(request)
    appendFileSync(
      join(workspace, 'easel-host-tools.jsonl'),
      `${JSON.stringify({ operation: request.operation })}\n`
    )
    return result.value
  }
  const scanResult = await call({ action: 'scan' })
  if (scanResult.kind !== 'assets') {
    throw new Error('Asset list expected')
  }
  const selected = scanResult.items.find((item) => item.date === '2026-10-12')
  if (!selected) {
    throw new Error('Dated asset expected')
  }
  await call({ action: 'tag', id: selected.id, add: ['摄影', '可复用'] })
  const exactResult = await call({ action: 'list', since: '2026-10-11', until: '2026-10-11' })
  const sinceResult = await call({ action: 'search', since: '2026-10-11' })
  const untilResult = await call({ action: 'list', until: '2026-10-11' })
  const combinedResult = await call({
    action: 'search',
    query: '三脚架',
    platform: 'xiaohongshu',
    date: '2026-10',
    since: '2026-10-11',
    until: '2026-10-12',
    tags: ['摄影', '可复用']
  })
  const reportResult = await call({ action: 'report', since: '2026-10-11', until: '2026-10-12' })
  const reverseResult = await call({ action: 'list', since: '2026-10-12', until: '2026-10-10' })
  const { skillSha256 } = JSON.parse(
    readFileSync(join(workspace, 'original-skill-task.json'), 'utf8')
  )
  writeFileSync(
    join(workspace, 'outputs/module-result.json'),
    JSON.stringify({
      scanResult,
      exactResult,
      sinceResult,
      untilResult,
      combinedResult,
      reportResult,
      reverseResult,
      skillSha256
    })
  )
  writeFileSync(
    join(workspace, 'outputs/date-selection.md'),
    '摄影三脚架日期检索的协议测试报告，不是自然岗位证据。'.repeat(12)
  )
  const proof = assetdatesScenario.verify(workspace)
  expect(proof.fullOriginalInstructionsPrepared).toBe(true)
  expect(proof.dateRangeMatched).toBe(true)
  expect(proof.generatedSha256).toMatch(/^[a-f0-9]{64}$/)
  writeFileSync(join(workspace, 'outputs/xhs-note-20261010.md'), 'Changed')
  expect(() => assetdatesScenario.verify(workspace)).toThrow()
})
