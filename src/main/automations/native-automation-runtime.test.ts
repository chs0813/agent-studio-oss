import { describe, expect, it, vi } from 'vitest'
import type {
  AutomationRun,
  AutomationDispatchResult,
  AutomationPrecheckResult,
  AutomationRunOutputSnapshot
} from '../../shared/automations-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { NativeAutomationRuntime } from './native-automation-runtime'

function fixture(output?: (item: NativeChatQueueItem) => Promise<AutomationRunOutputSnapshot>) {
  let run: AutomationRun = {
    id: 'run',
    automationId: 'automation',
    runNumber: 1,
    title: 'Run 1',
    scheduledFor: 1,
    status: 'pending',
    trigger: 'manual',
    workspaceId: 'workspace',
    sessionKind: 'native',
    chatSessionId: null,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: null,
    dispatchedAt: null,
    createdAt: 1,
    nativeTarget: {
      managedAgentId: 'directory-agent',
      prompt: 'Frozen request',
      precheck: null,
      reuseSession: false
    }
  }
  const item: NativeChatQueueItem = {
    id: 'original-queue-item',
    hostKey: 'local',
    idempotencyKey: 'automation:run',
    text: 'Frozen request',
    status: 'working',
    createdAt: '2026-10-15T00:00:00Z',
    updatedAt: '2026-10-15T00:00:00Z',
    binding: {
      agent: 'hermes',
      sessionId: 'isolated-session',
      cwd: '/workspace',
      managedAgentId: 'directory-agent'
    }
  }
  let accepted: NativeChatQueueItem | null = null
  const prepare = vi.fn(async () => item.binding)
  const save = vi.fn(async (result: AutomationDispatchResult) => {
    run = { ...run, ...result }
    return run
  })
  const findAccepted = vi.fn(async () => accepted)
  const send = vi.fn(async () => {
    accepted = item
    return { ok: true as const, queueItemId: item.id, queueStatus: item.status }
  })
  const precheck = vi.fn<() => Promise<AutomationPrecheckResult | null>>(async () => null)
  const runtime = new NativeAutomationRuntime({
    read: () => run,
    save,
    prepare,
    findAccepted,
    send,
    precheck,
    ...(output ? { output } : {})
  })
  return {
    runtime,
    prepare,
    save,
    send,
    findAccepted,
    precheck,
    item,
    run: () => run,
    accept: (value: NativeChatQueueItem = item) => {
      accepted = value
    },
    patch: (value: Partial<AutomationRun>) => {
      run = { ...run, ...value }
    }
  }
}

describe('direct automation original native queue', () => {
  it('persists intent before admission and records the original queue receipt', async () => {
    const f = fixture()
    await f.runtime.dispatch(f.run())
    expect(f.save.mock.calls[0][0]).toMatchObject({ status: 'dispatching' })
    expect(f.send).toHaveBeenCalledWith(f.item.binding, 'Frozen request', 'automation:run')
    expect(f.run()).toMatchObject({ status: 'dispatched', nativeQueueItemId: f.item.id })
  })

  it('recovers an accepted request without preparing or sending again', async () => {
    const f = fixture()
    f.accept()
    await f.runtime.dispatch(f.run())
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
    expect(f.run()).toMatchObject({ nativeQueueItemId: f.item.id, status: 'dispatched' })
  })

  it('keeps an unverifiable original task active and never resends it', async () => {
    const f = fixture()
    f.accept({ ...f.item, status: 'unknown' })
    f.patch({ status: 'dispatched', nativeQueueItemId: f.item.id })
    await f.runtime.reconcile([f.run()])
    expect(f.run().status).toBe('dispatched')
    expect(f.send).not.toHaveBeenCalled()
  })

  it('projects completion from the original receipt', async () => {
    const f = fixture()
    f.accept({ ...f.item, status: 'completed' })
    f.patch({ status: 'dispatched', nativeQueueItemId: f.item.id })
    await f.runtime.reconcile([f.run()])
    expect(f.run().status).toBe('completed')
  })

  it('does not resend a dispatched task whose receipt is temporarily unavailable', async () => {
    const f = fixture()
    f.patch({ status: 'dispatched', nativeQueueItemId: f.item.id })
    await f.runtime.reconcile([f.run()])
    expect(f.run()).toMatchObject({ status: 'dispatched' })
    expect(f.send).not.toHaveBeenCalled()
  })

  it('refuses a replay whose frozen request differs from the accepted queue text', async () => {
    const f = fixture()
    f.accept({ ...f.item, text: 'Other task' })
    await expect(f.runtime.dispatch(f.run())).rejects.toThrow(
      'native_chat_queue_idempotency_conflict'
    )
    expect(f.send).not.toHaveBeenCalled()
  })

  it('serializes concurrent admission for one run', async () => {
    const f = fixture()
    await Promise.all([f.runtime.dispatch(f.run()), f.runtime.dispatch(f.run())])
    expect(f.prepare).toHaveBeenCalledTimes(1)
    expect(f.send).toHaveBeenCalledTimes(1)
  })
  it('does not rewrite an unchanged queue projection or its dispatch clock', async () => {
    const f = fixture()
    f.accept()
    f.patch({ status: 'dispatched', nativeQueueItemId: f.item.id })
    await f.runtime.reconcile([f.run()])
    expect(f.save).not.toHaveBeenCalled()
  })

  it('recovers a lost admission response using the original accepted receipt', async () => {
    const f = fixture()
    f.send.mockImplementationOnce(async () => {
      f.accept()
      throw new Error('response lost')
    })
    await f.runtime.dispatch(f.run())
    expect(f.run()).toMatchObject({ status: 'dispatched', nativeQueueItemId: f.item.id })
    expect(f.send).toHaveBeenCalledTimes(1)
  })

  it('never admits a scheduled task after its frozen precheck fails', async () => {
    const f = fixture()
    f.patch({ trigger: 'scheduled' })
    f.precheck.mockResolvedValueOnce({
      command: 'false',
      exitCode: 1,
      timedOut: false,
      durationMs: 1,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: null,
      startedAt: 1,
      completedAt: 2
    })
    await f.runtime.dispatch(f.run())
    expect(f.run().status).toBe('skipped_precheck')
    expect(f.prepare).not.toHaveBeenCalled()
    expect(f.send).not.toHaveBeenCalled()
  })

  it('retains completion while making an unverifiable output explicit', async () => {
    const f = fixture(async () => {
      throw new Error('history unavailable')
    })
    f.accept({ ...f.item, status: 'completed' })
    await f.runtime.dispatch(f.run())
    expect(f.run()).toMatchObject({
      status: 'completed',
      nativeQueueItemId: f.item.id,
      outputSnapshot: null,
      error: 'automation_native_output_unverifiable'
    })
  })

  it('stores only the output supplied for the accepted native turn', async () => {
    const f = fixture(async (item) => {
      expect(item.id).toBe('original-queue-item')
      return {
        format: 'plain_text',
        content: 'Verified original reply',
        capturedAt: 2,
        truncated: false
      }
    })
    f.accept({ ...f.item, status: 'completed' })
    await f.runtime.dispatch(f.run())
    expect(f.run()).toMatchObject({
      status: 'completed',
      outputSnapshot: { content: 'Verified original reply' },
      error: null
    })
  })
})
