import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installFakeAppEnvironment } from '../../../config/scripts/vitest-host-ports-setup'
import { WorkflowDefinitionSchema } from '../../shared/agent-studio/workflow-types'
import { getAutomationWorkflowRunId } from '../../shared/automation-workflow-run'
import { createWorkflowRun } from '../workflow/workflow-retained-run.test-fixtures'
import { AutomationService } from './service'
import { createNativeWorkflowAutomationHistoryReader } from './native-workflow-automation-history'
import { createN8nAutomationRuntimeFixture } from './n8n-automation-runtime.fixture'

const state = { directory: '' }
vi.mock('electron', () => ({
  app: { getPath: () => state.directory },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  }
}))
beforeEach(() => {
  state.directory = mkdtempSync(join(tmpdir(), 'studio-retained-native-history-'))
  installFakeAppEnvironment({ getPath: () => state.directory })
})
afterEach(() => {
  rmSync(state.directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})
async function fixture() {
  const f = await createN8nAutomationRuntimeFixture({
    directory: state.directory,
    retainedWorkflowRef: {
      workflowId: 'retained',
      version: 2,
      executionAuthority: 'native_orchestration'
    }
  })
  const definition = WorkflowDefinitionSchema.parse({
    schemaVersion: 1,
    workflowId: 'retained',
    title: 'Retained approval',
    nodes: [
      {
        id: 'approve',
        kind: 'approval',
        title: 'Approve',
        dependsOn: [],
        approvalPrompt: 'Approve'
      }
    ]
  })
  const legacy = createWorkflowRun(
    { definition, workflowRunId: 'retained-live', correlationId: f.run.id },
    definition,
    new Date().toISOString()
  )
  const old = f.runs.updateRun({
    runId: f.run.id,
    status: 'dispatched',
    sessionKind: 'workflow',
    workflowRunId: legacy.workflowRunId
  })
  return { ...f, original: f, legacy, old }
}
describe('retained native Workflow automation history', () => {
  it('never falls back to a terminal or old workflow when the n8n owner is unavailable', async () => {
    const f = await createN8nAutomationRuntimeFixture()
    f.runs.updateRun({ runId: f.run.id, status: 'completed' })
    const send = vi.fn()
    const service = new AutomationService(f.store)
    service.setWebContents({ isDestroyed: () => false, send })
    service.setRendererReady()
    try {
      expect(await service.runNow(f.automation.id)).toMatchObject({
        status: 'skipped_unavailable',
        error: 'n8n_automation_service_unavailable'
      })
      expect(send).not.toHaveBeenCalledWith('automations:dispatchRequested', expect.anything())
      expect(f.transport).not.toHaveBeenCalled()
    } finally {
      service.stop()
    }
  })
  it('recovers a persisted dispatching intent accepted before its history link was saved', async () => {
    const f = await fixture()
    f.legacy.workflowRunId = getAutomationWorkflowRunId(f.automation.id, f.old.id)
    f.runs.updateRun({ runId: f.old.id, status: 'dispatching', workflowRunId: null })
    const service = new AutomationService(f.store, { workflowRunReader: () => [f.legacy] })
    try {
      await service.runNow(f.automation.id)
      expect(f.store.listAutomationRuns().find((run) => run.id === f.old.id)).toMatchObject({
        status: 'dispatched',
        workflowRunId: f.legacy.workflowRunId
      })
      f.legacy.status = 'completed'
      await service.runNow(f.automation.id)
      expect(f.store.listAutomationRuns().find((run) => run.id === f.old.id)?.status).toBe(
        'completed'
      )
      expect(f.transport).not.toHaveBeenCalled()
    } finally {
      service.stop()
    }
  })
  it.each([
    { status: 'completed', expected: 'completed', error: null },
    { status: 'failed', expected: 'dispatch_failed', error: 'workflow_run_failed' },
    { status: 'blocked', expected: 'dispatch_failed', error: 'workflow_run_blocked' },
    { status: 'cancelled', expected: 'dispatch_failed', error: 'workflow_run_cancelled' }
  ] as const)(
    'keeps the original $status outcome after retiring new native dispatch',
    async ({ status, expected, error }) => {
      const f = await fixture()
      f.legacy.status = status
      const authority = { list: vi.fn(() => [f.legacy]) }
      const reader = createNativeWorkflowAutomationHistoryReader({ authority })
      const service = new AutomationService(f.store, { workflowRunReader: reader })
      try {
        expect(await service.runNow(f.automation.id)).toMatchObject({
          status: 'skipped_unavailable',
          error: 'workflow_automation_n8n_migration_required'
        })
        const saved = f.store.listAutomationRuns().find((run) => run.id === f.old.id)
        expect(saved).toMatchObject({
          status: expected,
          error,
          workflowRunId: f.legacy.workflowRunId
        })
        f.original.reload()
        expect(f.original.store.listAutomationRuns().find((run) => run.id === f.old.id)).toEqual(
          saved
        )
        expect(authority.list).toHaveBeenCalled()
        expect(f.transport).not.toHaveBeenCalled()
      } finally {
        service.stop()
      }
    }
  )
  it('retains a live old run without compiling or dispatching another business run', async () => {
    const f = await fixture()
    const reader = createNativeWorkflowAutomationHistoryReader({
      authority: { list: () => [f.legacy] }
    })
    const service = new AutomationService(f.store, { workflowRunReader: reader })
    try {
      await service.runNow(f.automation.id)
      expect(f.store.listAutomationRuns().find((run) => run.id === f.old.id)).toEqual(f.old)
      f.legacy.status = 'completed'
      await service.runNow(f.automation.id)
      expect(f.store.listAutomationRuns().find((run) => run.id === f.old.id)?.status).toBe(
        'completed'
      )
    } finally {
      service.stop()
    }
  })
  it('does not turn a missing original owner record into a failed execution', async () => {
    const f = await fixture()
    const service = new AutomationService(f.store, { workflowRunReader: () => [] })
    try {
      await service.runNow(f.automation.id)
      expect(f.store.listAutomationRuns().find((run) => run.id === f.old.id)).toEqual(f.old)
      expect(f.transport).not.toHaveBeenCalled()
    } finally {
      service.stop()
    }
  })
})
