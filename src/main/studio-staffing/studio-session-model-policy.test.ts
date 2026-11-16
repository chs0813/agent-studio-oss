import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'
import { StudioSessionModelPolicy } from './studio-session-model-policy'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'

function fixture() {
  let current = 'sonnet'
  let model: string | null = 'opus'
  let local = true
  const events = new Map<string, StudioRuntimeEvent>()
  const adapter = {
    getSessionControls: vi.fn(async (): Promise<NativeSessionControlsSnapshot> => ({
      options: [
        {
          id: 'model',
          label: 'Model',
          category: 'model',
          valueSource: 'reported' as const,
          transport: 'agent-session' as const,
          settable: true,
          kind: {
            type: 'select' as const,
            currentValue: current,
            choices: ['sonnet', 'opus'].map((value) => ({ value, label: value }))
          }
        }
      ],
      commands: [],
      approvals: []
    })),
    setSessionControl: vi.fn(
      async (_binding: NativeSessionBinding, _id: string, value: SessionOptionValue) => {
        if (typeof value === 'string') {
          current = value
        }
        return { options: [], commands: [], approvals: [] }
      }
    )
  }
  const policy = new StudioSessionModelPolicy({
    modelFor: () => model,
    localAgent: () => local,
    events: {
      latest: (_kind, key) => events.get(key) ?? null,
      append: (input) => {
        const event = {
          id: 'event',
          at: new Date().toISOString(),
          agentId: null,
          roomId: null,
          sessionId: null,
          ticketId: null,
          reason: null,
          ...input
        }
        events.set(input.objectId, event)
        return event
      }
    }
  })
  const binding: NativeSessionBinding = {
    agent: 'claude',
    managedAgentId: 'staff',
    sessionId: 's',
    cwd: '/work'
  }
  return {
    policy,
    adapter,
    binding,
    events,
    change: (value: string | null) => {
      model = value
    },
    external: (value: string) => {
      current = value
    },
    remote: () => {
      local = false
    }
  }
}

describe('session model provenance', () => {
  it('preserves a manual choice acknowledged before the delayed new-session default runs', async () => {
    const f = fixture()
    await f.policy.manual(f.binding, f.adapter, 'model', 'sonnet')
    expect(await f.policy.prepare(f.binding, f.adapter, true)).toBe(false)
    expect(f.adapter.setSessionControl).toHaveBeenCalledTimes(1)
    expect(await f.policy.read(f.binding, f.adapter)).toEqual({ model: 'sonnet', source: 'manual' })
  })
  it('preserves legacy selection, applies new defaults, and follows on a later turn', async () => {
    const f = fixture()
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(false)
    expect(f.adapter.setSessionControl).not.toHaveBeenCalled()
    expect(await f.policy.prepare(f.binding, f.adapter, true)).toBe(true)
    f.change('sonnet')
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(true)
    expect(f.adapter.setSessionControl).toHaveBeenLastCalledWith(f.binding, 'model', 'sonnet')
  })
  it('keeps manual selection above a changed default and isolates sessions', async () => {
    const f = fixture()
    await f.policy.prepare(f.binding, f.adapter, true)
    await f.policy.manual(f.binding, f.adapter, 'model', 'sonnet')
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(false)
    expect(await f.policy.prepare({ ...f.binding, sessionId: 'other' }, f.adapter)).toBe(false)
    expect(f.adapter.setSessionControl).toHaveBeenCalledTimes(2)
  })
  it('does not infer manual intent from native changes or expired evidence', async () => {
    const f = fixture()
    await f.policy.prepare(f.binding, f.adapter, true)
    f.external('native-alias')
    f.change('sonnet')
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(false)
    f.events.clear()
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(false)
    expect(f.adapter.setSessionControl).toHaveBeenCalledTimes(1)
  })
  it('retains evidence after a failed asynchronous write and retries on a later turn', async () => {
    const f = fixture()
    await f.policy.prepare(f.binding, f.adapter, true)
    f.change('sonnet')
    f.adapter.setSessionControl.mockRejectedValueOnce(new Error('offline'))
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(false)
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(true)
  })
  it('can retry a failed new-session default on its first later turn', async () => {
    const f = fixture()
    f.adapter.setSessionControl.mockRejectedValueOnce(new Error('offline'))
    expect(await f.policy.prepare(f.binding, f.adapter, true)).toBe(false)
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(true)
    expect(f.adapter.setSessionControl).toHaveBeenCalledTimes(2)
  })
  it('never reads local native controls for remote or unknown hosts', async () => {
    const f = fixture()
    f.remote()
    expect(await f.policy.prepare(f.binding, f.adapter, true)).toBe(false)
    expect(await f.policy.read(f.binding, f.adapter)).toEqual({ model: null, source: 'unknown' })
    expect(f.adapter.getSessionControls).not.toHaveBeenCalled()
  })
  it('serializes an explicit manual change after an in-flight default application', async () => {
    const f = fixture()
    const snapshot = await f.adapter.getSessionControls()
    let release: (value: typeof snapshot) => void = () => undefined
    f.adapter.getSessionControls.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    const applying = f.policy.prepare(f.binding, f.adapter, true)
    await vi.waitFor(() => expect(f.adapter.getSessionControls).toHaveBeenCalledTimes(2))
    const manual = f.policy.manual(f.binding, f.adapter, 'model', 'sonnet')
    release(snapshot)
    await Promise.all([applying, manual])
    expect(await f.policy.read(f.binding, f.adapter)).toEqual({ model: 'sonnet', source: 'manual' })
    expect(await f.policy.prepare(f.binding, f.adapter)).toBe(false)
  })
})
