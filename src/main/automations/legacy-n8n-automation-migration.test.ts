import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installFakeAppEnvironment } from '../../../config/scripts/vitest-host-ports-setup'
import { WorkflowDefinitionSchema } from '../../shared/agent-studio/workflow-types'
import { WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR } from '../../shared/automation-workflow-run'
import { createWorkflowRun } from '../workflow/workflow-retained-run.test-fixtures'
import { AutomationService } from './service'
import { createAutomationRunWriter } from './automation-run-writer'
import { RuntimeAutomationController } from '../runtime/runtime-automation-controller'
import {
  createN8nAutomationRuntimeFixture,
  n8nAutomationFixtureRef as ref
} from './n8n-automation-runtime.fixture'

const state = { directory: '' }
const systems = ['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const
vi.mock('electron', () => ({
  app: { getPath: () => state.directory },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  }
}))
beforeEach(() => {
  state.directory = mkdtempSync(join(tmpdir(), 'studio-legacy-n8n-migration-'))
  installFakeAppEnvironment({ getPath: () => state.directory })
})
afterEach(() => {
  rmSync(state.directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})

// Protocol fixture + real Store/service: this does not claim live n8n or Agent execution.
it.each(systems)(
  'migrates a retained %s binding without replaying its live run or losing either history',
  async (agentId) => {
    const f = await createN8nAutomationRuntimeFixture({
      directory: state.directory,
      agentId,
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
          approvalPrompt: 'Original approval'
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
    const rendererSend = vi.fn()
    const makeService = () => {
      const service = new AutomationService(f.store, {
        n8nWorkflowDispatcher: f.runtime,
        workflowRunReader: () => [legacy]
      })
      service.setWebContents({ isDestroyed: () => false, send: rendererSend })
      service.setRendererReady()
      return service
    }
    let service = makeService()
    try {
      // Use the original runtime update and its Store owner fence; no replacement writer.
      const controller = consumerController(f.store)
      await controller.update(
        f.automation.id,
        { workflowRef: ref },
        {
          expectedOwner: { selector: { kind: 'self' } }
        }
      )
      expect(f.store.listAutomationRuns().find((run) => run.id === old.id)).toEqual(old)
      const refused = await service.runNow(f.automation.id)
      expect(refused).toMatchObject({
        status: 'skipped_unavailable',
        error: WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR
      })
      expect(f.transport).not.toHaveBeenCalled()
      legacy.status = 'completed'
      const admitted = await service.runNow(f.automation.id)
      expect(admitted).toMatchObject({
        status: 'dispatched',
        workflowRunId: null,
        n8nExecution: { executionId: '17', engineConnectionId: ref.engineConnectionId }
      })
      const completedLegacy = f.store.listAutomationRuns().find((run) => run.id === old.id)
      expect(completedLegacy).toMatchObject({
        status: 'completed',
        workflowRunId: 'retained-live'
      })
      expect(completedLegacy?.n8nExecution).toBeFalsy()
      const history = f.store.listAutomationRuns(f.automation.id)
      service.stop()
      f.reload()
      expect(f.store.listAutomationRuns(f.automation.id)).toEqual(history)
      expect(f.store.listAutomations()[0]?.workflowRef).toEqual(ref)
      service = makeService()
      const afterRestart = await service.runNow(f.automation.id)
      expect(afterRestart.error).toBe(WORKFLOW_AUTOMATION_CONCURRENCY_LIMIT_ERROR)
      f.native.status = 'completed'
      const runs = createAutomationRunWriter(f.store, null)
      await f.runtime.reconcile(f.store.listAutomationRuns(), async (result) =>
        runs.updateRun(result)
      )
      expect(f.store.listAutomationRuns().find((run) => run.id === admitted.id)).toMatchObject({
        status: 'completed',
        n8nExecution: admitted.n8nExecution
      })
      expect(f.store.listAutomationRuns().find((run) => run.id === old.id)).toEqual(completedLegacy)
      expect(
        f.transport.mock.calls.filter(([url]) => String(url).includes('/webhook/'))
      ).toHaveLength(1)
      expect(rendererSend).not.toHaveBeenCalledWith(
        'automations:dispatchRequested',
        expect.anything()
      )
      expect(rendererSend).not.toHaveBeenCalledWith('automations:dispatch', expect.anything())
    } finally {
      service.stop()
    }
  }
)

function consumerController(store: ConstructorParameters<typeof RuntimeAutomationController>[0]) {
  const unexpectedTarget = async (): Promise<never> => {
    throw new Error('A version-only update must preserve the existing target')
  }
  return new RuntimeAutomationController(store, {
    showRepo: unexpectedTarget,
    showManagedWorktree: unexpectedTarget
  })
}

it.each(systems)(
  'refreshes the %s consumer version without mutating or replaying its accepted run',
  async (agentId) => {
    const f = await createN8nAutomationRuntimeFixture({ directory: state.directory, agentId })
    const accepted = await f.runtime.dispatch({ ...f, runPrecheck: async () => null })
    const history = f.store.listAutomationRuns(f.automation.id)
    const before = f.store.listAutomations()[0]
    f.changeVersion()
    const next = await f.runtime.reference(f.connectionId, ref.workflowId)
    const controller = consumerController(f.store)
    await expect(
      controller.update(
        f.automation.id,
        { workflowRef: next },
        {
          expectedOwner: { selector: { kind: 'orphan' } }
        }
      )
    ).rejects.toThrow()
    expect(f.store.listAutomations()[0]).toEqual(before)
    const updated = await controller.update(
      f.automation.id,
      { workflowRef: next },
      {
        expectedOwner: { selector: { kind: 'self' } }
      }
    )
    expect(updated).toEqual({ ...before, workflowRef: next, updatedAt: updated.updatedAt })
    expect(f.store.listAutomationRuns(f.automation.id)).toEqual(history)
    f.reload()
    expect(f.store.listAutomations()[0]).toEqual(updated)
    expect(f.store.listAutomationRuns(f.automation.id)).toEqual(history)
    await f.runtime.dispatch({
      automation: updated,
      run: accepted,
      runs: f.runs,
      runPrecheck: async () => null
    })
    expect(
      f.transport.mock.calls.filter(([url]) => String(url).includes('/webhook/'))
    ).toHaveLength(1)
    expect(accepted.n8nExecution?.version).toBe(ref.version)
  }
)

it.each(['legacy', 'n8n-unavailable'] as const)(
  'coalesces repeated scheduled %s refusals without submitting a workflow',
  async (kind) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-08T09:00:00Z'))
    let service: AutomationService | undefined
    try {
      const f = await createN8nAutomationRuntimeFixture({
        directory: state.directory,
        retainedWorkflowRef:
          kind === 'legacy'
            ? { workflowId: 'retained', version: 2, executionAuthority: 'native_orchestration' }
            : undefined
      })
      f.runs.updateRun({ runId: f.run.id, status: 'completed' })
      service = new AutomationService(f.store, { tickMs: 86_400_000 })
      service.start()
      await vi.advanceTimersByTimeAsync(2 * 86_400_000)
      const scheduled = f.store
        .listAutomationRuns(f.automation.id)
        .filter((run) => run.trigger === 'scheduled')
      expect(scheduled).toHaveLength(1)
      expect(scheduled[0]).toMatchObject({
        status: 'skipped_unavailable',
        occurrenceCount: 2,
        error:
          kind === 'legacy'
            ? 'workflow_automation_n8n_migration_required'
            : 'n8n_automation_service_unavailable'
      })
      expect(f.transport).not.toHaveBeenCalled()
    } finally {
      service?.stop()
      vi.useRealTimers()
    }
  }
)

it.each(systems)(
  'refuses new legacy business runs for %s with and without a renderer',
  async (agentId) => {
    for (const nativeAuthority of [false, true]) {
      for (const foreground of [false, true]) {
        const f = await createN8nAutomationRuntimeFixture({
          directory: state.directory,
          agentId,
          retainedWorkflowRef: {
            workflowId: 'retained',
            version: 2,
            ...(nativeAuthority ? { executionAuthority: 'native_orchestration' as const } : {})
          }
        })
        f.runs.updateRun({ runId: f.run.id, status: 'completed' })
        const send = vi.fn()
        const service = new AutomationService(f.store, { n8nWorkflowDispatcher: f.runtime })
        if (foreground) {
          service.setWebContents({ isDestroyed: () => false, send })
          service.setRendererReady()
        }
        try {
          expect(await service.runNow(f.automation.id)).toMatchObject({
            status: 'skipped_unavailable',
            workflowRunId: null,
            error: 'workflow_automation_n8n_migration_required'
          })
          expect(f.transport).not.toHaveBeenCalled()
          expect(send).not.toHaveBeenCalledWith('automations:dispatchRequested', expect.anything())
        } finally {
          service.stop()
        }
      }
    }
  }
)
