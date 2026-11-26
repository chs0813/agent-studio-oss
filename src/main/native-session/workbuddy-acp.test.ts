import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { NativeSessionAdapterCapabilitiesSchema } from '../../shared/agent-studio/native-session-capability-types'
import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'
import * as processTreeTermination from '../../shared/child-process/process-tree-termination'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import { NativeSessionTurnInterruptedError } from './native-session-turn-interruption'

const fixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))
const binding = { agent: 'workbuddy', sessionId: 'original-workbuddy', cwd: '/original/project' }
const adapters: WorkBuddyAcpSessionAdapter[] = []
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

function adapter(changingCatalog = false) {
  const events: NativeSessionEvent[] = []
  const resolveRuntime = vi.fn(async () => ({
    executablePath: '/original/workbuddy-runtime',
    cliEntryPath: '/original/workbuddy-cli',
    productConfigPath: '/original/product.json',
    launchProductConfigPath: '/original/product.json',
    providerHome: '/original/workbuddy-home'
  }))
  let processCount = 0
  const spawnProcess = vi.fn<NativeSessionSpawn>((_program, args, options) => {
    processCount++
    return spawnNativeSessionProcess(
      process.execPath,
      [
        fixture,
        ...args.slice(1),
        ...(changingCatalog && processCount > 1 ? ['--catalog', 'fresh'] : [])
      ],
      { ...options, cwd: process.cwd() }
    )
  })
  const instance = new WorkBuddyAcpSessionAdapter({
    resolveRuntime,
    spawnProcess,
    requestTimeoutMs: 5_000
  })
  const removeListener = instance.onEvent((event) => events.push(event))
  adapters.push(instance)
  return { instance, events, resolveRuntime, spawnProcess, removeListener }
}

describe('WorkBuddy native adapter contract', () => {
  it('refreshes the original SID in an idle owner and preserves all reported settings', async () => {
    const { instance, spawnProcess } = adapter(true)
    await instance.resume(binding)
    for (const [id, value] of [
      ['model', 'primary-model'],
      ['thought_level', 'low'],
      ['mode', 'plan'],
      ['multitask', true]
    ] as const) {
      await instance.setSessionControl(binding, id, value)
    }
    const before = await instance.getSessionControls(binding)
    const refreshed = await instance.refreshSessionControls(binding)
    expect(spawnProcess).toHaveBeenCalledTimes(2)
    expect(refreshed.options.find((option) => option.id === 'model')?.kind).toMatchObject({
      currentValue: 'primary-model',
      choices: expect.arrayContaining([
        expect.objectContaining({ value: 'fresh-model', label: 'fresh-model' })
      ])
    })
    for (const option of before.options) {
      expect(refreshed.options.find((entry) => entry.id === option.id)?.kind.currentValue).toBe(
        option.kind.currentValue
      )
    }
    expect((await instance.resume(binding)).runtimeSessionId).toBe(binding.sessionId)
  })

  it('retains original settings when refresh discovery fails and the same SID recovers', async () => {
    const { instance, resolveRuntime, spawnProcess } = adapter()
    await instance.resume(binding)
    for (const [id, value] of [
      ['model', 'primary-model'],
      ['thought_level', 'low'],
      ['mode', 'plan'],
      ['multitask', true]
    ] as const) {
      await instance.setSessionControl(binding, id, value)
    }
    const expected = await instance.getSessionControls(binding)
    resolveRuntime.mockRejectedValueOnce(new Error('original runtime temporarily unavailable'))
    await expect(instance.refreshSessionControls(binding)).rejects.toThrow(
      'temporarily unavailable'
    )
    expect(spawnProcess).toHaveBeenCalledOnce()
    const recovered = await instance.getSessionControls(binding)
    for (const option of expected.options) {
      expect(recovered.options.find((entry) => entry.id === option.id)?.kind.currentValue).toBe(
        option.kind.currentValue
      )
    }
    expect((await instance.resume(binding)).runtimeSessionId).toBe(binding.sessionId)
  })

  it('reads a cold model directory without opening a second owner', async () => {
    const { instance, spawnProcess } = adapter()
    expect((await instance.refreshSessionControls(binding)).options).toHaveLength(4)
    expect(spawnProcess).toHaveBeenCalledOnce()
  })

  it('holds readers and writers until the previous owner closes and settings are restored', async () => {
    const { instance, spawnProcess } = adapter(true)
    await instance.resume(binding)
    await instance.setSessionControl(binding, 'multitask', true)
    let release: (() => void) | undefined
    const closing = new Promise<void>((resolve) => {
      release = resolve
    })
    const originalSignal = processTreeTermination.signalProcessTree
    const signal = vi
      .spyOn(processTreeTermination, 'signalProcessTree')
      .mockImplementationOnce(async (...args) => {
        await closing
        return originalSignal(...args)
      })
    const refreshing = instance.refreshSessionControls(binding)
    try {
      await vi.waitFor(() => expect(signal).toHaveBeenCalledOnce())
      const reader = instance.getSessionControls(binding)
      await expect(instance.send(binding, 'normal')).rejects.toThrow('native_session_busy')
      expect(spawnProcess).toHaveBeenCalledOnce()
      release?.()
      expect(await reader).toEqual(await refreshing)
      expect(spawnProcess).toHaveBeenCalledTimes(2)
      expect(
        (await reader).options.find((option) => option.id === 'multitask')?.kind.currentValue
      ).toBe(true)
    } finally {
      release?.()
      signal.mockRestore()
      await refreshing
    }
  })

  it('does not stop an active prompt to refresh its model directory', async () => {
    const { instance, spawnProcess, events } = adapter()
    await instance.resume(binding)
    const pending = instance.send(binding, 'hold').catch((error: unknown) => error)
    await vi.waitFor(() =>
      expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
    )
    const controls = await instance.getSessionControls(binding)
    expect(controls.options.length).toBeGreaterThan(0)
    expect(controls.options.every((option) => !option.settable)).toBe(true)
    expect((await instance.getSessionControls(binding)).options).toEqual(controls.options)
    await expect(instance.refreshSessionControls(binding)).rejects.toThrow('native_session_busy')
    expect(spawnProcess).toHaveBeenCalledOnce()
    await instance.abort(binding)
    await pending
    expect(
      (await instance.getSessionControls(binding)).options.some((option) => option.settable)
    ).toBe(true)
  })

  it('answers a history read from another view on the held owner while a send is working', async () => {
    const { instance, spawnProcess, events } = adapter()
    const room = { ...binding, workspaceId: 'room' }
    await instance.resume(room)
    const pending = instance.send(room, 'hold').catch((error: unknown) => error)
    await vi.waitFor(() =>
      expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
    )
    const history = await instance.readHistory({ ...binding, workspaceId: 'chat-view' }, 20)
    expect(history.length).toBeGreaterThan(0)
    expect(spawnProcess).toHaveBeenCalledOnce()
    await instance.abort(room)
    await pending
  })

  it('checks the existing send guard before restoring native permissions after interruption', async () => {
    const { instance, events } = adapter()
    await instance.resume(binding)
    await instance.setSessionControl(binding, 'mode', 'plan')
    const pending = instance.send(binding, 'hold').catch((error: unknown) => error)
    await vi.waitFor(() =>
      expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
    )
    await instance.abort(binding)
    await pending
    const beforeMutation = vi.fn(() => {
      throw new Error('original send grant revoked')
    })
    const beforeSend = vi.fn()
    await expect(instance.send(binding, 'normal', { beforeMutation, beforeSend })).rejects.toThrow(
      'grant revoked'
    )
    expect(beforeMutation).toHaveBeenCalledOnce()
    expect(beforeSend).not.toHaveBeenCalled()
  })
  it('uses one writer for concurrent readers of the same original SID', async () => {
    const { instance, spawnProcess, resolveRuntime } = adapter()
    const [resumed, controls] = await Promise.all([
      instance.resume(binding),
      instance.getSessionControls(binding)
    ])
    expect(resumed.runtimeSessionId).toBe(binding.sessionId)
    expect(resumed.messages).toHaveLength(2)
    expect(controls.options).toHaveLength(4)
    expect(spawnProcess).toHaveBeenCalledOnce()
    expect(resolveRuntime).toHaveBeenCalledOnce()
    expect(NativeSessionAdapterCapabilitiesSchema.parse(instance.capabilities)).toMatchObject({
      history: 'snapshot',
      concurrency: 'single_writer',
      deliveryReceipt: 'terminal_result'
    })
  })

  it('retries discovery after an unavailable original runtime without leaving an owner', async () => {
    const { instance, resolveRuntime, spawnProcess } = adapter()
    resolveRuntime.mockRejectedValueOnce(new Error('original runtime unavailable'))
    await expect(instance.resume(binding)).rejects.toThrow('original runtime unavailable')
    expect(spawnProcess).not.toHaveBeenCalled()
    await expect(instance.resume(binding)).resolves.toMatchObject({
      runtimeSessionId: binding.sessionId
    })
    expect(spawnProcess).toHaveBeenCalledOnce()
    expect(instance.getContext({ ...binding, sessionId: 'not-connected' })).toEqual({})
    await instance.abort({ ...binding, sessionId: 'not-connected' })
    expect(spawnProcess).toHaveBeenCalledOnce()
  })

  it('rejects overlapping creations and keeps the caller identity attached to the created SID', async () => {
    const { instance, spawnProcess } = adapter()
    const input = {
      ...binding,
      sessionId: '',
      managedAgentId: 'stable-test-agent',
      agentInstanceId: 'original-profile'
    }
    const pending = instance.createSession(input)
    await expect(instance.createSession(input)).rejects.toThrow('busy')
    const created = await pending
    const owned = { ...input, sessionId: created.runtimeSessionId }
    await expect(
      instance.getSessionControls({ ...owned, managedAgentId: 'other-agent' })
    ).rejects.toThrow('native_session_binding_conflict')
    await expect(
      instance.getSessionControls({ ...owned, agentInstanceId: 'other-profile' })
    ).rejects.toThrow('native_session_binding_conflict')
    await instance.send(owned, 'normal')
    expect(instance.getContext(owned).contextUsage?.usedTokens).toBe(200)
    expect(spawnProcess).toHaveBeenCalledTimes(2)
    expect(spawnProcess.mock.calls[1]?.[2].env?.ORCA_AGENT_SESSION_ID).toBe(owned.sessionId)
  })

  it('rejects a different provider or original cwd without launching a replacement', async () => {
    const { instance, spawnProcess } = adapter()
    await expect(instance.resume({ ...binding, agent: 'grok' })).rejects.toThrow(
      'workbuddy_session_binding_invalid'
    )
    expect(spawnProcess).not.toHaveBeenCalled()
    await instance.resume(binding)
    await expect(instance.resume({ ...binding, cwd: '/another/project' })).rejects.toThrow(
      'native_session_binding_conflict'
    )
    expect(spawnProcess).toHaveBeenCalledOnce()
  })

  it('loads the created native SID once in an attributed child', async () => {
    const { instance, spawnProcess } = adapter()
    const input = { ...binding, sessionId: '' }
    const created = await instance.createSession(input)
    expect(created.runtimeSessionId).toBe('created-workbuddy')
    expect(input.sessionId).toBe('')
    const owned = { ...input, sessionId: created.runtimeSessionId }
    await instance.resume(owned)
    await instance.resume(owned)
    expect(spawnProcess).toHaveBeenCalledTimes(2)
    expect(spawnProcess.mock.calls[1]?.[2].env?.ORCA_AGENT_SESSION_ID).toBe(
      created.runtimeSessionId
    )
  })

  it('keeps native option readback and serialized prompt selection on the same process', async () => {
    const { instance, spawnProcess } = adapter()
    await instance.resume(binding)
    const selected = await instance.setSessionControl(binding, 'model', 'primary-model')
    expect(selected.options.find((option) => option.id === 'model')?.kind).toMatchObject({
      currentValue: 'primary-model'
    })
    const beforeMutation = vi.fn()
    await instance.send({ ...binding, model: 'fast-model', effort: 'low' }, 'normal', {
      beforeSend: vi.fn(),
      beforeMutation
    })
    expect(beforeMutation).toHaveBeenCalledTimes(2)
    const snapshot = await instance.getSessionControls(binding)
    expect(snapshot.options.find((option) => option.id === 'model')?.kind).toMatchObject({
      currentValue: 'fast-model'
    })
    expect(snapshot.options.find((option) => option.id === 'thought_level')?.kind).toMatchObject({
      currentValue: 'low'
    })
    expect(spawnProcess).toHaveBeenCalledOnce()
    await expect(instance.setSessionControl(binding, 'model', 'not-advertised')).rejects.toThrow(
      'native_session_control_unsupported'
    )
  })

  it('returns a receipt only after native completion and reuses the existing approval mechanism', async () => {
    const { instance, events } = adapter()
    await instance.getSessionControls(binding)
    const pending = instance.sendWithReceipt(binding, 'permission')
    await vi.waitFor(async () => {
      expect((await instance.getSessionControls(binding)).approvals).toHaveLength(1)
    })
    const approval = (await instance.getSessionControls(binding)).approvals[0]
    if (!approval) {
      throw new Error('missing native approval')
    }
    await expect(instance.respondSessionApproval(binding, approval.id, 'invented')).rejects.toThrow(
      'native_approval_request_unavailable'
    )
    await instance.respondSessionApproval(binding, approval.id, 'allow-once')
    const result = await pending
    expect(events.findLast((event) => event.lifecycle)?.lifecycle).toMatchObject({
      state: 'completed',
      turnId: result.turnId
    })
  })

  it('answers an approval on the asking process even after the chat binding changed mid-turn', async () => {
    const { instance, spawnProcess } = adapter()
    await instance.getSessionControls(binding)
    const pending = instance.sendWithReceipt(binding, 'permission')
    await vi.waitFor(async () => {
      expect((await instance.getSessionControls(binding)).approvals).toHaveLength(1)
    })
    const approval = (await instance.getSessionControls(binding)).approvals[0]
    if (!approval) {
      throw new Error('missing native approval')
    }
    // The inline card sends the chat's current binding; the popover sends the original one.
    const changed = { ...binding, model: 'fast-model', effort: 'low' }
    await instance.respondSessionApproval(changed, approval.id, 'allow-once')
    await pending
    expect(spawnProcess).toHaveBeenCalledOnce()
  })

  it('reserves the writer before model setup so concurrent sends cannot change its parameters', async () => {
    const { instance } = adapter()
    await instance.resume(binding)
    const pending = instance
      .send({ ...binding, model: 'primary-model' }, 'normal')
      .catch((error: unknown) => error)
    const beforeMutation = vi.fn()
    await expect(
      instance.send({ ...binding, model: 'fast-model', effort: 'low' }, 'normal', {
        beforeSend: vi.fn(),
        beforeMutation
      })
    ).rejects.toThrow('busy')
    expect(beforeMutation).not.toHaveBeenCalled()
    await pending
    expect(
      (await instance.getSessionControls(binding)).options.find((option) => option.id === 'model')
        ?.kind
    ).toMatchObject({
      currentValue: 'primary-model'
    })
  })

  it('finishes a native parameter write before another writer can submit a turn', async () => {
    const { instance } = adapter()
    await instance.resume(binding)
    const writing = instance
      .setSessionControl(binding, 'model', 'primary-model')
      .catch((error: unknown) => error)
    await expect(instance.send(binding, 'normal')).rejects.toThrow('busy')
    await writing
    expect(
      (await instance.getSessionControls(binding)).options.find((option) => option.id === 'model')
        ?.kind
    ).toMatchObject({ currentValue: 'primary-model' })
  })

  it('does not restart while cancellation is in flight and loads the same SID once afterward', async () => {
    const { instance, events, spawnProcess } = adapter()
    await instance.resume(binding)
    const pending = instance.sendWithReceipt(binding, 'hold').catch((error: unknown) => error)
    await vi.waitFor(() => {
      expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
    })
    await expect(instance.send(binding, 'normal')).rejects.toThrow('busy')
    await expect(instance.setSessionControl(binding, 'multitask', true)).rejects.toThrow('busy')
    await instance.abort(binding)
    expect(await pending).toBeInstanceOf(NativeSessionTurnInterruptedError)
    const [first, second] = await Promise.all([instance.resume(binding), instance.resume(binding)])
    expect(first.runtimeSessionId).toBe(binding.sessionId)
    expect(second.runtimeSessionId).toBe(binding.sessionId)
    expect(spawnProcess).toHaveBeenCalledTimes(2)
  })

  it('stops the owner when native cancellation does not settle the prompt and resumes the same SID', async () => {
    const { instance, events, spawnProcess } = adapter()
    await instance.resume(binding)
    await instance.setSessionControl(binding, 'mode', 'plan')
    const pending = instance
      .sendWithReceipt(binding, 'hold-ignore-cancel')
      .catch((error: unknown) => error)
    await vi.waitFor(() =>
      expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
    )
    await instance.abort(binding)
    expect(await pending).toBeInstanceOf(NativeSessionTurnInterruptedError)
    expect(
      (await instance.getSessionControls(binding)).options.find((option) => option.id === 'mode')
        ?.kind.currentValue
    ).toBe('plan')
    await expect(instance.send(binding, 'normal')).resolves.toBeUndefined()
    expect(spawnProcess).toHaveBeenCalledTimes(2)
  })

  it('retains the original owner and refuses replacement when close is unverified', async () => {
    const { instance, events, spawnProcess } = adapter()
    await instance.resume(binding)
    const pending = instance.sendWithReceipt(binding, 'hold').catch((error: unknown) => error)
    await vi.waitFor(() => {
      expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
    })
    const signal = vi
      .spyOn(processTreeTermination, 'signalProcessTree')
      .mockResolvedValueOnce(false)
    vi.useFakeTimers()
    try {
      const stopping = instance.abort(binding).catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(10_001)
      expect(await stopping).toEqual(new Error('workbuddy_process_exit_unverifiable'))
      expect(await pending).toEqual(new Error('workbuddy_process_exit_unverifiable'))
      expect(spawnProcess).toHaveBeenCalledOnce()
    } finally {
      signal.mockRestore()
      vi.useRealTimers()
    }
    await instance.resume(binding)
    expect(spawnProcess).toHaveBeenCalledTimes(2)
  })

  it('closes a resumed owner on explicit abort even without a Studio prompt', async () => {
    const { instance, spawnProcess } = adapter()
    await instance.resume(binding)
    await instance.setSessionControl(binding, 'model', 'primary-model')
    await instance.abort(binding)
    expect(
      (await instance.getSessionControls(binding)).options.find((option) => option.id === 'model')
        ?.kind.currentValue
    ).toBe('primary-model')
    expect(spawnProcess).toHaveBeenCalledTimes(2)
  })

  it('rejects unadvertised commands explicitly', async () => {
    const { instance } = adapter()
    await expect(instance.runSessionCommand(binding, 'not-advertised')).rejects.toThrow(
      'native_session_command_unsupported'
    )
  })

  it('unsubscribes callbacks and permits a later connection after explicit close', async () => {
    const { instance, events, spawnProcess, removeListener } = adapter()
    await instance.resume(binding)
    removeListener()
    const count = events.length
    await instance.send(binding, 'normal')
    expect(events).toHaveLength(count)
    await instance.close()
    await instance.resume(binding)
    expect(spawnProcess).toHaveBeenCalledTimes(2)
  })
})
