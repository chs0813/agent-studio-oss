import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  trusted: true,
  connectionId: 'engine',
  client: { stopExecution: vi.fn(), retryExecution: vi.fn() },
  control: { read: vi.fn(), outputs: vi.fn(), cancel: vi.fn(), retry: vi.fn(), decide: vi.fn() }
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      state.handlers.set(name, handler)
  }
}))
vi.mock('../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => '/owned-test-data'
}))
vi.mock('../workflow-n8n/n8n-engine-connection', () => ({
  N8nEngineConnection: vi.fn(function () {
    return {
      status: () => ({ settings: { connectionId: state.connectionId } }),
      client: () => state.client
    }
  })
}))
vi.mock('../workflow-n8n/n8n-execution-controls', () => ({
  N8nExecutionControlOwner: vi.fn(function () {
    return state.control
  })
}))
vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: () => {
    if (!state.trusted) {
      throw new Error('untrusted_browser_renderer')
    }
  }
}))
import { registerN8nEngineHandlers } from './n8n-engine'

async function invoke(name: string, ...args: unknown[]) {
  const handler = state.handlers.get(name)
  if (!handler) {
    throw new Error('missing handler')
  }
  return handler({}, ...args)
}
beforeEach(() => {
  vi.clearAllMocks()
  state.handlers.clear()
  state.trusted = true
  state.connectionId = 'engine'
  state.control.read.mockResolvedValue({ execution: { id: '1', status: 'error' } })
  state.control.cancel.mockResolvedValue({
    execution: { id: '1', status: 'running' },
    cancellationPending: true
  })
  state.client.stopExecution.mockResolvedValue({ id: '1', status: 'canceled' })
  state.control.retry.mockResolvedValue({ id: 'retry', status: 'new' })
  state.client.retryExecution.mockResolvedValue({ id: 'retry', status: 'new' })
  registerN8nEngineHandlers({ getSettings: vi.fn(), updateSettings: vi.fn() })
})
it.each(['start', 'get'] as const)(
  'retains the trusted renderer boundary for public workflow %s',
  async (operation) => {
    state.trusted = false
    await expect(invoke(`n8nEngine:runs:${operation}`, {})).rejects.toThrow(
      'untrusted_browser_renderer'
    )
  }
)
it.each(['getControls', 'getOutputs', 'decide', 'cancel', 'retry'] as const)(
  'rejects a captured old service before scoped %s even with the same execution ID',
  async (operation) => {
    state.connectionId = 'another-engine'
    await expect(
      invoke(`n8nEngine:executions:${operation}`, {
        connectionId: 'engine',
        executionId: '1',
        ...(operation === 'decide' ? { decision: 'approved' } : {})
      })
    ).rejects.toThrow('n8n_execution_connection_changed')
    for (const method of Object.values(state.control)) {
      expect(method).not.toHaveBeenCalled()
    }
  }
)
it.each(['getOutputs', 'decide', 'cancel', 'retry'] as const)(
  'retains the trusted renderer boundary for scoped %s',
  async (operation) => {
    state.trusted = false
    await expect(
      invoke(`n8nEngine:executions:${operation}`, {
        connectionId: 'engine',
        executionId: '1',
        ...(operation === 'decide' ? { decision: 'approved' } : {})
      })
    ).rejects.toThrow('untrusted_browser_renderer')
    for (const method of Object.values(state.control)) {
      expect(method).not.toHaveBeenCalled()
    }
  }
)
it('forwards scoped operations to the same original owner and returns accepted retry identity before any new read', async () => {
  const scope = { connectionId: 'engine', executionId: '1' }
  state.control.outputs.mockResolvedValue({ execution: { id: '1' }, outputs: [] })
  await expect(invoke('n8nEngine:executions:getOutputs', scope)).resolves.toMatchObject({
    outputs: []
  })
  expect(state.control.outputs).toHaveBeenCalledExactlyOnceWith('1')
  await expect(invoke('n8nEngine:executions:getControls', scope)).resolves.toMatchObject({
    execution: { id: '1' }
  })
  await invoke('n8nEngine:executions:cancel', scope)
  const approvalRef = `sha256:${'a'.repeat(64)}`
  await invoke('n8nEngine:executions:decide', { ...scope, decision: 'approved', approvalRef })
  state.control.read.mockRejectedValue(new Error('new execution not yet readable'))
  await expect(invoke('n8nEngine:executions:retry', scope)).resolves.toMatchObject({ id: 'retry' })
  expect(state.control.read).toHaveBeenCalledExactlyOnceWith('1')
  expect(state.control.cancel).toHaveBeenCalledExactlyOnceWith('1')
  expect(state.control.decide).toHaveBeenCalledExactlyOnceWith(
    '1',
    'approved',
    approvalRef,
    undefined
  )
  expect(state.control.retry).toHaveBeenCalledExactlyOnceWith('1', false)
})
it('refuses extra fields and missing execution scope before touching the original owner', async () => {
  for (const input of [
    { executionId: '1' },
    { connectionId: 'engine', executionId: '1', unexpectedField: true }
  ]) {
    await expect(invoke('n8nEngine:executions:getControls', input)).rejects.toThrow()
  }
  expect(state.control.read).not.toHaveBeenCalled()
})
it('routes legacy stop through native cancellation and returns its actual still-running summary', async () => {
  await expect(invoke('n8nEngine:stopExecution', '1')).resolves.toMatchObject({
    id: '1',
    status: 'running'
  })
  expect(state.control.cancel).toHaveBeenCalledExactlyOnceWith('1')
  expect(state.client.stopExecution).not.toHaveBeenCalled()
})
it('routes legacy retry through the original native-state-aware owner', async () => {
  await expect(invoke('n8nEngine:retryExecution', '1', false)).resolves.toMatchObject({
    id: 'retry'
  })
  expect(state.control.retry).toHaveBeenCalledExactlyOnceWith('1', false)
  expect(state.client.retryExecution).not.toHaveBeenCalled()
})
it('forwards a verified checkpoint reference through the retained trusted IPC entry', async () => {
  const approvalRef = `sha256:${'a'.repeat(64)}`
  const notes = 'Exact review notes\n{{ unchanged }}'
  await invoke('n8nEngine:decideExecution', '1', 'approved', approvalRef, notes)
  expect(state.control.decide).toHaveBeenCalledExactlyOnceWith('1', 'approved', approvalRef, notes)
})
it('rejects a malformed checkpoint reference before either control entry', async () => {
  await expect(
    invoke('n8nEngine:decideExecution', '1', 'approved', 'not-a-reference')
  ).rejects.toThrow()
  await expect(
    invoke('n8nEngine:executions:decide', {
      connectionId: 'connection',
      executionId: '1',
      decision: 'approved',
      approvalRef: 'not-a-reference'
    })
  ).rejects.toThrow()
  expect(state.control.decide).not.toHaveBeenCalled()
})
it.each([42, null, 'x'.repeat(10_001)])(
  'refuses invalid review notes before changing the wait',
  async (notes) => {
    const approvalRef = `sha256:${'a'.repeat(64)}`
    await expect(
      invoke('n8nEngine:decideExecution', '1', 'approved', approvalRef, notes)
    ).rejects.toThrow()
    await expect(
      invoke('n8nEngine:executions:decide', {
        connectionId: 'connection',
        executionId: '1',
        decision: 'approved',
        approvalRef,
        notes
      })
    ).rejects.toThrow()
    expect(state.control.decide).not.toHaveBeenCalled()
  }
)
it.each(['stopExecution', 'retryExecution', 'cancelExecution', 'decideExecution'])(
  'requires the original trusted renderer before %s',
  async (operation) => {
    state.trusted = false
    await expect(
      invoke(`n8nEngine:${operation}`, '1', operation === 'retryExecution' ? false : 'approved')
    ).rejects.toThrow('untrusted_browser_renderer')
    expect(state.control.cancel).not.toHaveBeenCalled()
    expect(state.control.retry).not.toHaveBeenCalled()
    expect(state.control.decide).not.toHaveBeenCalled()
  }
)
