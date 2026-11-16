import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'
import { WorkBuddyAcpBridge } from './workbuddy-acp-bridge'
import * as processTreeTermination from '../../shared/child-process/process-tree-termination'

const fixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))
const runtime = {
  executablePath: '/original/workbuddy-runtime',
  cliEntryPath: '/original/workbuddy-cli',
  productConfigPath: '/original/product.json',
  launchProductConfigPath: '/original/product.json',
  providerHome: '/original/workbuddy-home'
}
const bridges: WorkBuddyAcpBridge[] = []
afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.close()))
})

function bridge(sessionId = 'original-workbuddy', model?: string, gateway = false) {
  const events: NativeSessionEvent[] = []
  const callerBinding = { agent: 'workbuddy', sessionId, cwd: '/original/project', model }
  const spawnProcess = vi.fn<NativeSessionSpawn>((_program, _args, options) =>
    spawnNativeSessionProcess(process.execPath, [fixture], {
      ...options,
      cwd: process.cwd(),
      ...(gateway ? { env: { ...options.env, WORKBUDDY_FIXTURE_GATEWAY: '1' } } : {})
    })
  )
  const instance = new WorkBuddyAcpBridge(
    callerBinding,
    runtime,
    { spawnProcess, requestTimeoutMs: 1_000 },
    (event) => events.push(event)
  )
  bridges.push(instance)
  return { instance, events, spawnProcess, callerBinding }
}

describe('WorkBuddy original ACP session bridge', () => {
  it('rejects a foreign provider or a missing original working directory before launching', () => {
    const spawnProcess = vi.fn<NativeSessionSpawn>()
    for (const binding of [
      { agent: 'claude', sessionId: 'original', cwd: '/original/project' },
      { agent: 'workbuddy', sessionId: 'original' }
    ]) {
      expect(() => new WorkBuddyAcpBridge(binding, runtime, { spawnProcess }, vi.fn())).toThrow(
        'workbuddy_session_binding_invalid'
      )
    }
    expect(spawnProcess).not.toHaveBeenCalled()
  })
  it('loads original history and parameters using the original product runtime and SID', async () => {
    const { instance, spawnProcess } = bridge()
    const resumed = await instance.resume()
    expect(resumed.runtimeSessionId).toBe('original-workbuddy')
    expect(resumed.messages.map((message) => message.blocks)).toEqual([
      [{ type: 'text', text: 'Earlier user question' }],
      [{ type: 'text', text: 'Earlier native answer' }]
    ])
    expect(resumed.messages[0]?.id).toBe('workbuddy-history:0')
    expect(spawnProcess).toHaveBeenCalledWith(
      runtime.executablePath,
      expect.arrayContaining([
        runtime.cliEntryPath,
        '--serve',
        '--acp',
        '--acp-transport',
        'stdio'
      ]),
      expect.objectContaining({
        cwd: '/original/project',
        env: expect.objectContaining({ CODEBUDDY_CONFIG_DIR: runtime.providerHome })
      })
    )
    expect(instance.controls.read().options.find((option) => option.id === 'model')?.kind).toEqual(
      expect.objectContaining({ currentValue: 'fast-model' })
    )
  })

  it('creates a provider SID and adopts it without mutating the caller binding', async () => {
    const { instance, callerBinding } = bridge('')
    await expect(instance.create()).resolves.toEqual({ runtimeSessionId: 'created-workbuddy' })
    expect(instance.controls.read().options).toHaveLength(4)
    expect(instance.binding.sessionId).toBe('created-workbuddy')
    expect(callerBinding.sessionId).toBe('')
  })

  it('rejects a second creation while the original creation is in flight', async () => {
    const { instance, spawnProcess } = bridge('')
    const creating = instance.create()
    await expect(instance.create()).rejects.toThrow('busy')
    await creating
    expect(spawnProcess).toHaveBeenCalledOnce()
  })

  it('moves a session without a model off WorkBuddy account models onto Agent Gateway', async () => {
    const moved = bridge('original-workbuddy', undefined, true).instance
    await moved.resume()
    expect(moved.controls.read().options.find((option) => option.id === 'model')?.kind).toEqual(
      expect.objectContaining({ currentValue: 'custom-local:agent-gateway-auto' })
    )
    const chosen = bridge('original-workbuddy', 'primary-model', true).instance
    await chosen.resume()
    expect(chosen.controls.read().options.find((option) => option.id === 'model')?.kind).toEqual(
      expect.objectContaining({ currentValue: 'primary-model' })
    )
  })

  it('restores an explicitly selected model through advertised native controls', async () => {
    const { instance } = bridge('original-workbuddy', 'primary-model')
    await instance.resume()
    expect(instance.controls.read().options.find((option) => option.id === 'model')?.kind).toEqual(
      expect.objectContaining({ currentValue: 'primary-model' })
    )
  })

  it('streams one bound turn, filters foreign sessions and completes only after the prompt reply', async () => {
    const { instance, events } = bridge()
    const beforeSend = vi.fn()
    const result = await instance.prompt('normal', { beforeSend })
    expect(beforeSend).toHaveBeenCalledOnce()
    expect(result.aborted).toBe(false)
    expect(events.findLast((event) => event.message)?.message?.blocks).toEqual([
      { type: 'text', text: 'Working finished' }
    ])
    expect(events.at(-1)?.lifecycle).toEqual(
      expect.objectContaining({ state: 'completed', turnId: result.turnId })
    )
    expect(instance.getContext().contextUsage).toEqual(
      expect.objectContaining({ usedTokens: 200, contextWindowTokens: 1000 })
    )
  })

  it('exposes native approval choices and routes only the selected original option', async () => {
    const { instance } = bridge()
    await instance.resume()
    instance.controls.read()
    const prompt = instance.prompt('permission')
    await vi.waitFor(() => expect(instance.controls.read().approvals).toHaveLength(1))
    const approval = instance.controls.read().approvals[0]
    if (!approval) {
      throw new Error('missing native approval')
    }
    expect(approval.options).toEqual([{ id: 'allow-once', label: 'Allow once' }])
    instance.controls.approvals.respond(instance.binding, approval.id, 'allow-once')
    await expect(prompt).resolves.toEqual(expect.objectContaining({ aborted: false }))
    expect(instance.controls.read().approvals).toHaveLength(0)
  })

  it('drains a buffered native terminal reply after root exit before interrupting a turn', async () => {
    const { instance, events, spawnProcess } = bridge()
    await instance.resume()
    const child = spawnProcess.mock.results[0]?.value
    if (!child) {
      throw new Error('missing native child')
    }
    child.stdout.pause()
    child.once('exit', () => child.stdout.resume())
    const result = await instance.prompt('finish-and-exit')
    expect(result.aborted).toBe(false)
    expect(events.findLast((event) => event.message)?.message?.blocks).toEqual([
      { type: 'text', text: 'Working finished' }
    ])
    expect(events.findLast((event) => event.lifecycle)?.lifecycle?.state).toBe('completed')
    await vi.waitFor(() => expect(instance.isQuarantined()).toBe(true))
  })

  it('serializes turns and quarantines cancellation so late chunks cannot become a new turn', async () => {
    const { instance, events } = bridge()
    const pending = instance.prompt('hold')
    await vi.waitFor(() => expect(events.some((event) => event.message)).toBe(true))
    await expect(instance.prompt('normal')).rejects.toThrow('busy')
    await instance.abort()
    await expect(pending).resolves.toEqual(expect.objectContaining({ aborted: true }))
    expect(events.findLast((event) => event.lifecycle)?.lifecycle?.state).toBe('interrupted')
    await expect(instance.prompt('normal')).rejects.toThrow('quarantined')
    expect(events.findLast((event) => event.message)?.message?.blocks).toEqual([
      { type: 'text', text: 'Working' }
    ])
  })

  it('preserves provider failures without fabricating successful completion', async () => {
    const { instance, events } = bridge()
    await expect(instance.prompt('failure')).rejects.toThrow('Original provider failure')
    expect(events.at(-1)?.lifecycle?.state).toBe('interrupted')
    expect(events.at(-1)?.terminalFailure).not.toBe(true)
  })

  it('requires a native terminal result before emitting completion', async () => {
    const { instance, events } = bridge()
    await expect(instance.prompt('malformed')).rejects.toThrow('workbuddy_terminal_result_invalid')
    expect(events.at(-1)?.lifecycle?.state).toBe('interrupted')
  })

  it('marks a lost native process interrupted without declaring the provider turn failed', async () => {
    const { instance, events } = bridge()
    await expect(instance.prompt('exit')).rejects.toThrow('WorkBuddy ACP exited with 7')
    expect(instance.isQuarantined()).toBe(true)
    expect(events.at(-1)?.lifecycle?.state).toBe('interrupted')
    expect(events.at(-1)?.terminalFailure).not.toBe(true)
  })

  it('handles a failed spawn without inventing a live process', async () => {
    const { instance, spawnProcess } = bridge()
    const child = spawnNativeSessionProcess(`${fixture}.missing`, [], {
      cwd: process.cwd(),
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe']
    })
    spawnProcess.mockReturnValueOnce(child)
    await expect(instance.resume()).rejects.toThrow('ENOENT')
    expect(child.pid).toBeUndefined()
    bridges.splice(bridges.indexOf(instance), 1)
    vi.useFakeTimers()
    try {
      const closed = expect(instance.close()).resolves.toBeUndefined()
      await vi.advanceTimersByTimeAsync(10_001)
      await closed
      expect(instance.isQuarantined()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('retains an owned process when exit cannot be verified and lets its owner finish cleanup', async () => {
    const { instance } = bridge()
    await instance.resume()
    const signal = vi
      .spyOn(processTreeTermination, 'signalProcessTree')
      .mockResolvedValueOnce(false)
    vi.useFakeTimers()
    try {
      const closed = instance.close().catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(10_001)
      expect(await closed).toEqual(new Error('workbuddy_process_exit_unverifiable'))
      await expect(instance.resume()).rejects.toThrow('quarantined')
    } finally {
      signal.mockRestore()
      vi.useRealTimers()
      await instance.close()
    }
  })

  it('honors a rejected send guard before a provider prompt is submitted', async () => {
    const { instance, events } = bridge()
    await expect(
      instance.prompt('normal', {
        beforeSend: () => {
          throw new Error('authorization expired')
        }
      })
    ).rejects.toThrow('authorization expired')
    expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(false)
  })

  it('rechecks an existing mutation guard before applying a selected model', async () => {
    const { instance, events } = bridge('original-workbuddy', 'primary-model')
    await expect(
      instance.prompt('normal', {
        beforeSend: vi.fn(),
        beforeMutation: () => {
          throw new Error('mutation authorization expired')
        }
      })
    ).rejects.toThrow('mutation authorization expired')
    expect(instance.controls.read().options.find((option) => option.id === 'model')?.kind).toEqual(
      expect.objectContaining({ currentValue: 'fast-model' })
    )
    expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(false)
  })
})
