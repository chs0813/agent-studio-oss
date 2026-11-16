import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { publishlogScenario } from './easel-publishlog-workflow-scenario.mjs'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'
import { easelRecipeScenarioEvidenceSchema } from './easel-scenario-artifact-evidence'
import {
  parseEaselCalendarNativeRequest,
  parseEaselPublishLogNativeRequest
} from '../../src/main/media/easel-calendar-log-native-tools'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})
it('verifies actual native values and unchanged synthetic history, refusing a mutated history', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'studio-publish-log-protocol-'))
  await publishlogScenario.prepare(workspace)
  const content = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
    chooseFiles: async () => []
  })
  const calls: object[] = []
  const log = async (operation: string, fields: object = {}) => {
    const request = parseEaselPublishLogNativeRequest({ operation, ...fields })
    calls.push(request)
    return content.execute(request)
  }
  const range = { since: '2026-10-01', until: '2026-10-01' }
  const untilOnly = await log('publish-log.query', { until: '2026-10-01' })
  const sameDay = await log('publish-log.query', range)
  const nextDay = await log('publish-log.query', { since: '2026-10-02' })
  const reversed = await log('publish-log.query', { since: '2026-10-02', until: '2026-10-01' })
  const dayStats = await log('publish-log.stat', { ...range, by: 'platform' })
  const allStats = await log('publish-log.stat', { by: 'platform' })
  const calendarList = await content.execute(
    parseEaselCalendarNativeRequest({ operation: 'schedule.list' })
  )
  calls.push({ operation: 'schedule.list' })
  writeFileSync(
    join(workspace, 'easel-host-tools.jsonl'),
    calls.map((call) => JSON.stringify(call)).join('\n')
  )
  const tasks = JSON.parse(readFileSync(join(workspace, 'original-tasks.json'), 'utf8'))
  writeFileSync(
    join(workspace, 'outputs/module-result.json'),
    JSON.stringify({
      untilOnly,
      sameDay,
      nextDay,
      reversed,
      dayStats,
      allStats,
      calendarList,
      skillHashes: Object.fromEntries(
        tasks.map((task: { name: string; skillSha256: string }) => [task.name, task.skillSha256])
      )
    })
  )
  if (dayStats.value.kind !== 'publish_log' || typeof dayStats.value.result.warning !== 'string') {
    throw new Error('Actual original warning required')
  }
  writeFileSync(
    join(workspace, 'outputs/publication-history-readback.md'),
    '显式合成测试历史，未执行回调和自动接线。'.repeat(40) + dayStats.value.result.warning
  )
  const evidence = easelRecipeScenarioEvidenceSchema.parse(publishlogScenario.verify(workspace))
  expect(evidence).toMatchObject({
    fixtureHistory: true,
    historyUnchanged: true,
    calendarFileCreated: false,
    realPublicationCount: 0,
    successCallbackExecuted: false,
    externalPublisherAutowiringTested: false
  })
  expect(() =>
    easelRecipeScenarioEvidenceSchema.parse({ ...evidence, generatedSha256: undefined })
  ).toThrow()
  expect(() =>
    easelRecipeScenarioEvidenceSchema.parse({
      ...evidence,
      artifacts: [{ sha256: `sha256:${evidence.generatedSha256}` }]
    })
  ).toThrow()
  const receiptPath = join(workspace, 'outputs/module-result.json')
  const originalReceipt = readFileSync(receiptPath)
  const invalidReceipt = JSON.parse(originalReceipt.toString())
  invalidReceipt.untilOnly = invalidReceipt.untilOnly.value
  writeFileSync(receiptPath, JSON.stringify(invalidReceipt))
  expect(() => publishlogScenario.verify(workspace)).toThrow()
  writeFileSync(receiptPath, originalReceipt)
  const file = join(workspace, 'outputs/_analytics/publish-log.json')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  data.entries[0].title = 'unexpected mutation'
  writeFileSync(file, JSON.stringify(data))
  expect(() => publishlogScenario.verify(workspace)).toThrow()
})
