import {
  createN8nAutomationRuntimeFixture as fixture,
  n8nAutomationFixtureRef as ref,
  n8nAutomationFixtureVersion as version
} from './n8n-automation-runtime.fixture'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { installFakeAppEnvironment } from '../../../config/scripts/vitest-host-ports-setup'
import { AutomationService } from './service'

const state = { directory: '' }
vi.mock('electron', () => ({
  app: { getPath: () => state.directory },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (v: Buffer) => v.toString()
  }
}))
beforeEach(() => {
  state.directory = mkdtempSync(join(tmpdir(), 'studio-n8n-automation-unit-'))
  installFakeAppEnvironment({ getPath: () => state.directory })
})
afterEach(() => {
  rmSync(state.directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('production n8n automation lifecycle', () => {
  it('keeps published reference reads passive and prepares the callback only for real dispatch', async () => {
    const f = await fixture()
    await f.runtime.reference(f.connectionId, ref.workflowId)
    expect(f.host.ensureCallbackReady).not.toHaveBeenCalled()
    expect(f.host.credentialForN8n).not.toHaveBeenCalled()
    await f.runtime.dispatch({
      automation: f.automation,
      run: f.run,
      runs: f.runs,
      runPrecheck: async () => null
    })
    expect(f.host.ensureCallbackReady).toHaveBeenCalledOnce()
  })
  it('durably freezes the selected workspace before n8n can admit its first native task', async () => {
    const f = await fixture()
    const expected = {
      nativePreparation: {
        selection: { workspaceMode: 'existing', workspaceId: 'wt1', baseBranch: null },
        tasks: []
      }
    }
    expect(f.run).toMatchObject(expected)
    expect(
      f
        .reload()
        .listAutomationRuns(f.automation.id)
        .find((run) => run.id === f.run.id)
    ).toMatchObject(expected)
  })

  it.each([
    { trigger: 'scheduled' as const, exitCode: 1, status: 'skipped_precheck' },
    { trigger: 'manual' as const, exitCode: 1, status: 'dispatched' },
    { trigger: 'scheduled' as const, exitCode: 0, status: 'dispatched' }
  ])(
    'preserves the original precheck policy for $trigger triggers with exit $exitCode',
    async ({ trigger, exitCode, status }) => {
      const f = await fixture()
      const automation = {
        ...f.automation,
        precheck: { command: 'original check', timeoutSeconds: 60 }
      }
      const run =
        trigger === 'scheduled' ? f.runs.createRun(automation, Date.now(), trigger) : f.run
      const runPrecheck = vi.fn(async () => ({
        command: automation.precheck.command,
        exitCode,
        timedOut: false,
        durationMs: 5,
        stdout: '',
        stderr: 'Original precheck refusal',
        stdoutTruncated: false,
        stderrTruncated: false,
        error: null,
        startedAt: 1,
        completedAt: 6
      }))
      const result = await f.runtime.dispatch({ automation, run, runs: f.runs, runPrecheck })
      expect(result.status).toBe(status)
      expect(f.host.ensureCallbackReady).toHaveBeenCalledTimes(
        status === 'skipped_precheck' ? 0 : 1
      )
      expect(runPrecheck).toHaveBeenCalledTimes(trigger === 'scheduled' ? 1 : 0)
      expect(
        f.transport.mock.calls.filter(([url]) => String(url).includes('/webhook/'))
      ).toHaveLength(status === 'skipped_precheck' ? 0 : 1)
      if (status === 'skipped_precheck') {
        expect(result.n8nExecution).toBeUndefined()
      }
    }
  )
  it('uses the original execution in both foreground and headless service dispatch', async () => {
    for (const foreground of [false, true]) {
      const f = await fixture()
      f.runs.updateRun({ runId: f.run.id, status: 'completed' })
      const service = new AutomationService(f.store, { n8nWorkflowDispatcher: f.runtime })
      const rendererSend = vi.fn()
      if (foreground) {
        service.setWebContents({ isDestroyed: () => false, send: rendererSend })
        service.setRendererReady()
      }
      await service.runNow(f.automation.id)
      const persisted = f.store
        .listAutomationRuns(f.automation.id)
        .find((candidate) => candidate.n8nExecution)
      expect(persisted).toMatchObject({
        status: 'dispatched',
        sessionKind: 'workflow',
        n8nExecution: { executionId: '17', engineConnectionId: ref.engineConnectionId },
        workflowRunId: null
      })
      expect(rendererSend).not.toHaveBeenCalledWith('automations:dispatch', expect.anything())
      service.stop()
    }
  })
  it('repairs a lost response from original history without sending twice and preserves live native work', async () => {
    const f = await fixture()
    f.setLoseResponse()
    const dispatch = () => f.runtime.dispatch({ ...f, runPrecheck: async () => null })
    expect(await dispatch()).toMatchObject({
      status: 'dispatching',
      error: 'n8n_automation_delivery_unverifiable'
    })
    f.store.flushOrThrow()
    const { Store } = await import('../persistence')
    const reloaded = new Store()
    expect(
      reloaded.listAutomationRuns().find((row) => row.id === f.run.id)?.n8nExecution
    ).toMatchObject({ executionId: null, version, engineConnectionId: ref.engineConnectionId })
    const update = async (result: Parameters<typeof f.runs.updateRun>[0]) =>
      f.runs.updateRun(result)
    await f.runtime.reconcile(f.store.listAutomationRuns(), update)
    expect(f.store.listAutomationRuns().find((row) => row.id === f.run.id)).toMatchObject({
      status: 'dispatched',
      n8nExecution: { executionId: '17' }
    })
    const existing = f.store.listAutomationRuns().find((row) => row.id === f.run.id)
    if (!existing) {
      throw new Error('Missing durable trigger row')
    }
    await f.runtime.dispatch({ ...f, run: existing, runPrecheck: async () => null })
    expect(
      f.transport.mock.calls.filter(([url]) => String(url).includes('/webhook/'))
    ).toHaveLength(1)
    f.native.status = 'completed'
    await f.runtime.reconcile(f.store.listAutomationRuns(), update)
    expect(f.store.listAutomationRuns().find((row) => row.id === f.run.id)?.status).toBe(
      'completed'
    )
  })
  it('fails changed published versions before delivery', async () => {
    const f = await fixture()
    f.changeVersion()
    expect(await f.runtime.dispatch({ ...f, runPrecheck: async () => null })).toMatchObject({
      status: 'dispatch_failed'
    })
    expect(
      f.transport.mock.calls.filter(([url]) => String(url).includes('/webhook/'))
    ).toHaveLength(0)
  })
})

it('requires actual engine application before creating a new automation reference', async () => {
  const f = await fixture()
  for (const status of [
    { status: 'unverifiable', reason: 'login_required' },
    { status: 'in_progress', liveVersionId: version, pendingVersionId: version },
    {
      status: 'published',
      liveVersionId: '22222222-2222-4222-8222-222222222222',
      pendingVersionId: null
    }
  ] as const) {
    f.readPublicationStatus.mockResolvedValueOnce(status)
    await expect(f.runtime.reference(f.connectionId, 'flow')).rejects.toThrow(
      'n8n_automation_publication_unverified'
    )
  }
  await expect(f.runtime.reference(f.connectionId, 'flow')).resolves.toEqual(ref)
})

it('keeps existing frozen-reference dispatch independent of editor login and never rereads an accepted run', async () => {
  const f = await fixture()
  f.readPublicationStatus.mockResolvedValue({ status: 'unverifiable', reason: 'login_required' })
  const first = await f.runtime.dispatch({
    automation: f.automation,
    run: f.run,
    runs: f.runs,
    runPrecheck: async () => null
  })
  expect(first.status).toBe('dispatched')
  expect(f.readPublicationStatus).not.toHaveBeenCalled()
  const writes = f.transport.mock.calls.length
  await f.runtime.dispatch({
    automation: f.automation,
    run: first,
    runs: f.runs,
    runPrecheck: async () => null
  })
  expect(f.transport.mock.calls).toHaveLength(writes)
})
