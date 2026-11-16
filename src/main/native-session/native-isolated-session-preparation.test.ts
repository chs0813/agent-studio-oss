import { describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import {
  prepareIsolatedNativeSession,
  type NativeSessionPreparation
} from './native-isolated-session-preparation'

function fixture() {
  const binding: NativeSessionBinding = {
    agent: 'workbuddy',
    managedAgentId: 'stable-agent',
    sessionId: 'original-session',
    cwd: '/default'
  }
  let creation: NativeSessionPreparation = {
    state: 'pending',
    creationId: 'automation-run-agent',
    sourceBinding: binding,
    executionWorkspace: {
      workspaceId: 'selected-workspace',
      cwd: '/selected',
      executionHostId: 'local'
    }
  }
  let storedBinding = binding
  const adapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.workbuddyAcp,
    createSession: vi.fn(async () => ({
      runtimeSessionId: 'child-session',
      providerSessionId: 'child-session'
    })),
    ensureCreatedSession: vi.fn(async () => {}),
    resume: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(),
    onEvent: vi.fn(() => () => undefined),
    close: vi.fn()
  } satisfies NativeSessionAdapter
  const save = vi.fn(async (next: NativeSessionPreparation, nextBinding: NativeSessionBinding) => {
    creation = structuredClone(next)
    storedBinding = structuredClone(nextBinding)
  })
  const prepare = () =>
    prepareIsolatedNativeSession({
      adapter,
      binding: storedBinding,
      creation,
      save,
      errorPrefix: 'n8n_automation_native'
    })
  return {
    adapter,
    prepare,
    save,
    get creation() {
      return creation
    },
    get binding() {
      return storedBinding
    }
  }
}

describe('isolated native preparation shared by review and automation', () => {
  it('claims durable creation before creating at the selected workspace and never sends a turn', async () => {
    const f = fixture()
    await f.prepare()
    expect(f.save.mock.calls[0]?.[0].state).toBe('creating')
    expect(f.save.mock.invocationCallOrder[0]).toBeLessThan(
      f.adapter.createSession.mock.invocationCallOrder[0]!
    )
    expect(f.adapter.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'workbuddy',
        managedAgentId: 'stable-agent',
        sourceSessionId: 'original-session',
        cwd: '/selected',
        sessionId: ''
      })
    )
    expect(f.binding).toMatchObject({
      sessionId: 'child-session',
      cwd: '/selected',
      sourceSessionId: 'original-session'
    })
    expect(f.creation.state).toBe('ready')
    expect(f.adapter.send).not.toHaveBeenCalled()
  })

  it('reuses the captured child after metadata registration failed instead of creating again', async () => {
    const f = fixture()
    f.adapter.ensureCreatedSession.mockRejectedValueOnce(new Error('metadata_unavailable'))
    await expect(f.prepare()).rejects.toThrow('metadata_unavailable')
    expect(f.creation.state).toBe('bound')
    await f.prepare()
    expect(f.adapter.createSession).toHaveBeenCalledTimes(1)
    expect(f.creation.state).toBe('ready')
  })

  it('does not recreate after an unconfirmed native creation response', async () => {
    const f = fixture()
    f.adapter.createSession.mockRejectedValueOnce(new Error('response_lost'))
    await expect(f.prepare()).rejects.toThrow('response_lost')
    expect(f.creation.state).toBe('creating')
    await expect(f.prepare()).rejects.toThrow('n8n_automation_native_creation_unconfirmed')
    expect(f.adapter.createSession).toHaveBeenCalledTimes(1)
  })
})
