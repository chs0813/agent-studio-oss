import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { N8nNativeAgentTasks } from './n8n-native-agent-task'
import { N8nNativeTaskControls } from './n8n-native-task-controls'
import { startN8nAgentTaskHttp } from './n8n-agent-task-http'

const binding: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'session',
  managedAgentId: 'test-agent',
  cwd: '/workspace'
}
const request = {
  executionId: 'execution',
  nodeId: 'agent-node',
  requestId: 'task',
  managedAgentId: 'test-agent',
  text: 'Task'
}
function requestIdentity() {
  const { text: _text, ...identity } = request
  return identity
}
const cleanups: (() => void)[] = []
it('uses the prepared automation child once and keeps its accepted receipt on replay', async () => {
  const f = owner()
  const frozen = { ...binding, sessionId: 'automation-child', cwd: '/selected' }
  const resolveBinding = vi.fn(f.dependencies.resolveBinding)
  const verifyAutomationOrigin = vi.fn(async () => frozen)
  const tasks = new N8nNativeAgentTasks({
    ...f.dependencies,
    resolveBinding,
    verifyAutomationOrigin,
    send: async (target, text, key, options) => {
      expect(options).toEqual({ frozenBinding: true, isolatedSession: true })
      return f.dependencies.send(target, text, key)
    }
  })
  const input = {
    ...request,
    automationOrigin: { intentId: 'run', workflowId: 'flow', versionId: 'v1' }
  }
  const first = await tasks.submit(input)
  expect(first.binding).toEqual(frozen)
  verifyAutomationOrigin.mockRejectedValue(new Error('execution now terminal'))
  expect((await tasks.submit(input)).id).toBe(first.id)
  expect(verifyAutomationOrigin).toHaveBeenCalledOnce()
  expect(resolveBinding).not.toHaveBeenCalled()
  expect(f.submit).toHaveBeenCalledOnce()
})

it('refuses an automation binding for another stable Agent before dispatch', async () => {
  const f = owner()
  const tasks = new N8nNativeAgentTasks({
    ...f.dependencies,
    verifyAutomationOrigin: async () => ({ ...binding, managedAgentId: 'another-agent' })
  })
  await expect(
    tasks.submit({
      ...request,
      automationOrigin: { intentId: 'run', workflowId: 'flow', versionId: 'v1' }
    })
  ).rejects.toThrow('n8n_automation_agent_mismatch')
  expect(f.submit).not.toHaveBeenCalled()
})

it('uses the frozen workflow binding and preserves one accepted request on replay', async () => {
  const f = owner()
  const frozen = { ...binding, cwd: '/original-workflow', model: 'configured-model' }
  const resolveBinding = vi.fn(async () => ({ ...binding, cwd: '/changed' }))
  const workflowAdmission = vi.fn(async () => ({ binding: frozen }))
  const tasks = new N8nNativeAgentTasks({
    ...f.dependencies,
    resolveBinding,
    workflowAdmission,
    send: async (target, text, key, options) => {
      expect(options).toEqual({ frozenBinding: true })
      return f.dependencies.send(target, text, key)
    }
  })
  const input = {
    executionId: 'workflow-execution',
    nodeId: 'task',
    requestId: 'first',
    managedAgentId: 'test-agent',
    text: 'Original workflow prompt',
    workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
  }
  const item = await tasks.submit(input)
  expect(item.binding).toEqual(frozen)
  expect((await tasks.submit(input)).id).toBe(item.id)
  expect(f.submit).toHaveBeenCalledOnce()
  expect(resolveBinding).not.toHaveBeenCalled()
  await expect(
    tasks.submit({
      ...input,
      automationOrigin: { intentId: 'auto', workflowId: 'flow', versionId: 'version' }
    })
  ).rejects.toThrow('n8n_native_origin_conflict')
  expect(f.submit).toHaveBeenCalledOnce()
})
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})

it('uses owner-derived revision instructions once per request without changing Agent identity', async () => {
  const f = owner()
  const frozen = { ...binding, cwd: '/original-workflow', model: 'configured-model' }
  let text = 'Original instruction\nVerified feedback: {{ literal }}'
  const tasks = new N8nNativeAgentTasks({
    ...f.dependencies,
    workflowAdmission: async () => ({ binding: frozen, text })
  })
  const input = {
    ...request,
    text: 'Frozen source instruction',
    requestId: 'first',
    workflowOrigin: { intentId: 'run', workflowRunId: 'run' }
  }
  const first = await tasks.submit(input)
  expect(first.text).toBe(text)
  expect(first.binding).toEqual(frozen)
  expect((await tasks.submit(input)).id).toBe(first.id)
  expect(f.submit).toHaveBeenCalledOnce()
  text = 'Owner verified revision instruction'
  await expect(tasks.submit(input)).rejects.toThrow('n8n_agent_task_request_conflict')
  expect(f.submit).toHaveBeenCalledOnce()
  const revision = await tasks.submit({ ...input, requestId: 'revision-1' })
  expect(revision.id).not.toBe(first.id)
  expect(revision.text).toBe(text)
  expect(revision.binding).toEqual(first.binding)
  expect((await tasks.submit({ ...input, requestId: 'revision-1' })).id).toBe(revision.id)
  const concurrent = new N8nNativeAgentTasks({
    ...f.dependencies,
    workflowAdmission: async () => ({ binding: frozen, text }),
    findAccepted: vi.fn(f.dependencies.findAccepted).mockResolvedValueOnce(null)
  })
  expect((await concurrent.submit({ ...input, requestId: 'revision-1' })).id).toBe(revision.id)
  expect(f.submit).toHaveBeenCalledTimes(2)
  await expect(tasks.submit({ ...input, preparedText: text })).rejects.toThrow()
  expect(f.submit).toHaveBeenCalledTimes(2)
})

it.each(['', ' '.repeat(3), 'x'.repeat(256_001)])(
  'refuses invalid owner-derived instructions before admission',
  async (text) => {
    const f = owner()
    const tasks = new N8nNativeAgentTasks({
      ...f.dependencies,
      workflowAdmission: async () => ({ binding, text })
    })
    await expect(
      tasks.submit({ ...request, workflowOrigin: { intentId: 'run', workflowRunId: 'run' } })
    ).rejects.toThrow()
    expect(f.submit).not.toHaveBeenCalled()
  }
)

function owner(databasePath = ':memory:', supportsSendGuard = false) {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const send = vi.fn(async () => ({ turnId: 'native-turn' }))
  const abort = vi.fn(async () => {})
  const adapter: NativeSessionAdapter = {
    ...(supportsSendGuard ? { supportsSendGuard: true as const } : {}),
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort,
    onEvent: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close: async () => {}
  }
  const queue = new NativeChatMessageQueue({
    databasePath,
    adapters: new Map([['grok', adapter]])
  })
  cleanups.push(() => queue.close())
  const submit = vi.fn(async (resolved: NativeSessionBinding, text: string, key: string) => ({
    ok: true as const,
    queueItemId: queue.enqueueManagedRequest({
      hostKey: 'local',
      binding: resolved,
      text,
      idempotencyKey: key
    }).id
  }))
  const dependencies = {
    connectionId: 'test-connection',
    findAccepted: async (managedAgentId: string, key: string) =>
      queue.findManagedRequest(managedAgentId, key),
    findAttempt: async (id: string, key: string, itemId?: string) =>
      queue.reconcileManagedRequest(id, key, { itemId }),
    resolveBinding: async () => binding,
    getQueue: async (resolved: NativeSessionBinding) =>
      queue.list({ hostKey: 'local', binding: resolved }),
    send: submit
  }
  return {
    queue,
    send,
    abort,
    adapter,
    submit,
    dependencies,
    emit: (event: NativeSessionEvent) => {
      for (const listener of listeners) {
        listener(event)
      }
    },
    tasks: new N8nNativeAgentTasks(dependencies)
  }
}

describe('n8n native task submissions through the durable native queue', () => {
  it('requires explicit execution retry and deduplicates repeated POSTs against the original failed item', async () => {
    const f = owner()
    const item = await f.tasks.submit(request)
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    f.emit({
      binding,
      lifecycle: { state: 'completed', turnId: 'native-turn', timestamp: Date.now() },
      terminalFailure: true,
      error: 'execution_failed'
    })
    const failed = await f.tasks.status(requestIdentity())
    const controls = new N8nNativeTaskControls(f.tasks, f.queue)
    await expect(controls.retry(requestIdentity())).rejects.toThrow('requires_new_attempt')
    await expect(
      controls.retry({ ...requestIdentity(), retryMode: 'new_attempt' })
    ).rejects.toThrow('retry_item_required')
    const endpoint = await startN8nAgentTaskHttp(f.tasks, undefined, controls)
    try {
      const retry = async () => {
        const response = await fetch(`${endpoint.url}/tasks/retry`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${endpoint.token}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ ...requestIdentity(), itemId: item.id, retryMode: 'new_attempt' })
        })
        expect(response.status).toBe(200)
        return response.json()
      }
      const first = await retry()
      const again = await retry()
      expect(again.item.id).toBe(first.item.id)
      expect(first.item).toMatchObject({ retryOfItemId: item.id })
      await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2))
      expect(await f.tasks.status(requestIdentity())).toMatchObject({
        id: first.item.id,
        status: 'submitted'
      })
      expect(await f.tasks.submit(request)).toMatchObject({ id: item.id, status: 'failed' })
      expect(f.queue.list(item).items.find((entry) => entry.id === item.id)).toEqual(failed)
      await expect(
        controls.retry({ ...requestIdentity(), itemId: first.item.id, retryMode: 'new_attempt' })
      ).rejects.toThrow('transition_conflict')
      expect(f.send).toHaveBeenCalledTimes(2)
    } finally {
      await endpoint.close()
    }
  })

  it('keeps same-bridge engine submissions separate and readable after owner recreation', async () => {
    const f = owner()
    const a = { ...request, engineConnectionId: 'engine-a' }
    const b = { ...request, engineConnectionId: 'engine-b' }
    const first = await f.tasks.submit(a)
    expect(
      await f.tasks.status({ ...requestIdentity(), engineConnectionId: 'engine-b' })
    ).toBeNull()
    const second = await f.tasks.submit(b)
    expect(second.id).not.toBe(first.id)
    const recovered = new N8nNativeAgentTasks(f.dependencies)
    expect(
      (await recovered.status({ ...requestIdentity(), engineConnectionId: 'engine-a' }))?.id
    ).toBe(first.id)
    expect(
      (await recovered.status({ ...requestIdentity(), engineConnectionId: 'engine-b' }))?.id
    ).toBe(second.id)
    expect((await recovered.submit(a)).id).toBe(first.id)
    expect(f.submit).toHaveBeenCalledTimes(2)
  })
  it('deduplicates concurrent requests and keeps the native receipt as the status source', async () => {
    const fixture = owner()
    const [first, second] = await Promise.all([
      fixture.tasks.submit(request),
      fixture.tasks.submit({ ...request, text: ' Task ' })
    ])
    expect(first.id).toBe(second.id)
    await vi.waitFor(() => expect(fixture.send).toHaveBeenCalledTimes(1))
    expect(
      await fixture.tasks.status({
        executionId: request.executionId,
        nodeId: request.nodeId,
        requestId: request.requestId,
        managedAgentId: request.managedAgentId
      })
    ).toMatchObject({ id: first.id, status: 'submitted', turnId: 'native-turn' })
    await expect(fixture.tasks.submit({ ...request, text: 'different' })).rejects.toThrow(
      'request_conflict'
    )
    expect(fixture.queue.list({ hostKey: 'local', binding }).items).toHaveLength(1)
  })

  it('returns a restart-unknown receipt without submitting the task again', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-task-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'queue.sqlite')
    const original = owner(path)
    const first = await original.tasks.submit(request)
    await vi.waitFor(() => expect(original.send).toHaveBeenCalledTimes(1))
    original.queue.close()
    const recovered = owner(path)
    expect(await recovered.tasks.submit(request)).toMatchObject({ id: first.id, status: 'unknown' })
    expect(recovered.submit).not.toHaveBeenCalled()
    expect(recovered.send).not.toHaveBeenCalled()
  })

  it('recovers the admitted session after registry changes, including after restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-binding-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'queue.sqlite')
    const original = owner(path)
    const item = await original.tasks.submit(request)
    await vi.waitFor(() => expect(original.send).toHaveBeenCalledTimes(1))
    original.queue.close()
    const recovered = owner(path)
    const resolveBinding = vi.fn(async () => ({
      ...binding,
      sessionId: 'new-session',
      cwd: '/new'
    }))
    const tasks = new N8nNativeAgentTasks({ ...recovered.dependencies, resolveBinding })
    expect(await tasks.status(requestIdentity())).toMatchObject({
      id: item.id,
      binding,
      status: 'unknown'
    })
    expect(await tasks.submit(request)).toMatchObject({ id: item.id, binding })
    expect(resolveBinding).not.toHaveBeenCalled()
    expect(recovered.submit).not.toHaveBeenCalled()
    expect(
      recovered.queue.list({ hostKey: 'local', binding: { ...binding, sessionId: 'new-session' } })
        .items
    ).toEqual([])
  })

  it('admits one item when concurrent registry resolutions select different sessions', async () => {
    const f = owner()
    let resolutions = 0
    const tasks = new N8nNativeAgentTasks({
      ...f.dependencies,
      resolveBinding: async () => ({ ...binding, sessionId: `session-${++resolutions}` })
    })
    const items = await Promise.all([tasks.submit(request), tasks.submit(request)])
    expect(items[0].id).toBe(items[1].id)
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
  })

  it('namespaces colliding execution IDs from different configured n8n services', async () => {
    const f = owner()
    const other = new N8nNativeAgentTasks({ ...f.dependencies, connectionId: 'other-connection' })
    const first = await f.tasks.submit(request)
    expect(await other.status(requestIdentity())).toBeNull()
    const second = await other.submit(request)
    expect(first.id).not.toBe(second.id)
    expect(other.executionKey(request.executionId)).not.toBe(
      f.tasks.executionKey(request.executionId)
    )
    expect(f.queue.list({ hostKey: 'local', binding }).items).toHaveLength(2)
  })

  it('refuses ambiguous or foreign persisted owners without choosing a session', async () => {
    const f = owner()
    const first = await f.tasks.submit(request)
    expect(() => f.queue.findManagedRequest('foreign-agent', first.idempotencyKey)).toThrow(
      'owner_mismatch'
    )
    f.queue.enqueue({
      hostKey: 'local',
      binding: { ...binding, sessionId: 'legacy-duplicate' },
      text: request.text,
      idempotencyKey: first.idempotencyKey
    })
    await expect(f.tasks.status(requestIdentity())).rejects.toThrow('ambiguous')
    await expect(f.tasks.submit(request)).rejects.toThrow('ambiguous')
  })

  it('cancels the queued admitted task through authenticated HTTP without touching active work', async () => {
    const f = owner()
    await f.tasks.submit({ ...request, requestId: 'blocking', text: 'blocking' })
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    const item = await f.tasks.submit(request)
    const endpoint = await startN8nAgentTaskHttp(
      f.tasks,
      undefined,
      new N8nNativeTaskControls(f.tasks, f.queue)
    )
    try {
      const response = await fetch(`${endpoint.url}/tasks/cancel`, {
        method: 'POST',
        headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(requestIdentity())
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ item: { id: item.id, status: 'cancelled' } })
      expect(f.abort).not.toHaveBeenCalled()
      expect(f.send).toHaveBeenCalledTimes(1)
    } finally {
      await endpoint.close()
    }
  })

  it('requests abort only for its active item and waits for native terminal evidence', async () => {
    const f = owner()
    const item = await f.tasks.submit(request)
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(1))
    const controls = new N8nNativeTaskControls(f.tasks, f.queue)
    expect(await controls.cancel(requestIdentity())).toMatchObject({
      id: item.id,
      status: 'submitted'
    })
    expect(f.abort).toHaveBeenCalledWith(binding)
    f.queue.close()
    await expect(f.queue.abortItem(item, item.id)).rejects.toThrow('closed')
  })

  it('cancels during resume without sending after the provider becomes ready', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const f = owner(':memory:', true)
    const nativeTransport = vi.fn(async () => ({ turnId: 'native-turn' }))
    f.adapter.send = async (_binding, _text, options) => {
      await gate
      options?.beforeSend()
      return nativeTransport()
    }
    await f.tasks.submit(request)
    await vi.waitFor(async () =>
      expect(await f.tasks.status(requestIdentity())).toMatchObject({ status: 'dispatching' })
    )
    const controls = new N8nNativeTaskControls(f.tasks, f.queue)
    expect(await controls.cancel(requestIdentity())).toMatchObject({ status: 'cancelled' })
    release?.()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(nativeTransport).not.toHaveBeenCalled()
    expect(f.abort).not.toHaveBeenCalled()
    expect(await f.tasks.status(requestIdentity())).toMatchObject({ status: 'cancelled' })
  })

  it('never retries or aborts a restart-unknown native turn', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-controls-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'queue.sqlite')
    const first = owner(path)
    await first.tasks.submit(request)
    await vi.waitFor(() => expect(first.send).toHaveBeenCalledTimes(1))
    first.queue.close()
    const recovered = owner(path)
    const controls = new N8nNativeTaskControls(recovered.tasks, recovered.queue)
    await expect(controls.retry(requestIdentity())).rejects.toThrow('transition_conflict')
    await expect(controls.cancel(requestIdentity())).rejects.toThrow('cancel_unverifiable')
    expect(recovered.send).not.toHaveBeenCalled()
    expect(recovered.abort).not.toHaveBeenCalled()
  })

  it('retries a certified pre-send failure in the original session through HTTP', async () => {
    const f = owner(':memory:', true)
    f.send.mockRejectedValueOnce(new Error('native_preflight_failed'))
    const item = await f.tasks.submit(request)
    await vi.waitFor(async () =>
      expect(await f.tasks.status(requestIdentity())).toMatchObject({ status: 'failed' })
    )
    const resolveBinding = vi.fn(async () => ({ ...binding, sessionId: 'different' }))
    const tasks = new N8nNativeAgentTasks({ ...f.dependencies, resolveBinding })
    const endpoint = await startN8nAgentTaskHttp(
      tasks,
      undefined,
      new N8nNativeTaskControls(tasks, f.queue)
    )
    try {
      const response = await fetch(`${endpoint.url}/tasks/retry`, {
        method: 'POST',
        headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(requestIdentity())
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ item: { id: item.id, binding } })
      await vi.waitFor(() => expect(f.send).toHaveBeenCalledTimes(2))
      expect(resolveBinding).not.toHaveBeenCalled()
      expect(f.queue.list({ hostKey: 'local', binding }).items).toHaveLength(1)
    } finally {
      await endpoint.close()
    }
  })

  it('refuses foreign queue receipts and unavailable native submission evidence', async () => {
    const fixture = owner()
    const foreign = new N8nNativeAgentTasks({
      ...fixture.dependencies,
      getQueue: async () => ({
        hostKey: 'local',
        binding: { ...binding, sessionId: 'foreign' },
        items: []
      })
    })
    await expect(foreign.submit(request)).rejects.toThrow('queue_scope_mismatch')
    expect(fixture.submit).not.toHaveBeenCalled()
    const missing = new N8nNativeAgentTasks({
      ...fixture.dependencies,
      send: async () => ({ ok: true })
    })
    await expect(missing.submit(request)).rejects.toThrow('receipt_unverifiable')
  })

  it('prevents n8n input from overriding the native Agent model, permissions or workspace', async () => {
    const fixture = owner()
    for (const extra of [{ model: 'different' }, { cwd: '/foreign' }, { permissionMode: 'full' }]) {
      await expect(fixture.tasks.submit({ ...request, ...extra })).rejects.toThrow()
    }
    expect(fixture.submit).not.toHaveBeenCalled()
  })

  it('requires a configured workspace and rejects receipts from another workspace', async () => {
    const fixture = owner()
    const unbound = new N8nNativeAgentTasks({
      ...fixture.dependencies,
      resolveBinding: async () => ({ ...binding, cwd: undefined })
    })
    await expect(unbound.submit(request)).rejects.toThrow('binding_mismatch')
    const foreign = new N8nNativeAgentTasks({
      ...fixture.dependencies,
      getQueue: async () => ({
        hostKey: 'local',
        binding: { ...binding, cwd: '/foreign' },
        items: []
      })
    })
    await expect(foreign.submit(request)).rejects.toThrow('queue_scope_mismatch')
    expect(fixture.submit).not.toHaveBeenCalled()
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'preserves the configured %s binding and propagates native admission failures',
    async (agent) => {
      const configured = {
        ...binding,
        agent,
        model: 'configured-model',
        effort: 'configured-effort'
      }
      const send = vi.fn(async () => ({ ok: false as const, error: 'native_admission_rejected' }))
      const tasks = new N8nNativeAgentTasks({
        connectionId: 'test-connection',
        findAccepted: async () => null,
        findAttempt: async () => null,
        resolveBinding: async () => configured,
        getQueue: async (resolved) => ({ hostKey: 'local', binding: resolved, items: [] }),
        send
      })
      await expect(tasks.submit(request)).rejects.toThrow('native_admission_rejected')
      expect(send).toHaveBeenCalledWith(configured, request.text, expect.stringMatching(/^n8n:/))
    }
  )
})

it.each(['n8n_workflow_execution_mismatch', 'sensitive provider input'])(
  'records pre-enqueue Workflow refusal without task text or unbounded errors (%s)',
  async (cause) => {
    const f = owner()
    const send = vi.fn(f.dependencies.send)
    const tasks = new N8nNativeAgentTasks({
      ...f.dependencies,
      send,
      workflowAdmission: async () => {
        throw new Error(cause)
      }
    })
    const attempt = tasks.submit({
      ...request,
      workflowOrigin: { workflowRunId: 'run', intentId: 'run' }
    })
    await expect(attempt).rejects.toMatchObject({
      message:
        cause === 'n8n_workflow_execution_mismatch' ? cause : 'n8n_workflow_execution_unverifiable',
      admission: {
        state: 'rejected',
        connectionId: f.dependencies.connectionId,
        identity: requestIdentity()
      }
    })
    await expect(attempt).rejects.toHaveProperty('admission.identity', requestIdentity())
    expect(send).not.toHaveBeenCalled()
  }
)
