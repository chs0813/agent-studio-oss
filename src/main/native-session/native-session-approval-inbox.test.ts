import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { describe, expect, it, vi } from 'vitest'
import { NativeSessionApprovalInbox } from './native-session-approval-inbox'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

describe('original provider approval inbox', () => {
  it('reports a missing provider instead of silently treating it as an empty inbox', async () => {
    const inbox = new NativeSessionApprovalInbox(new Map())
    const binding = { agent: 'hermes', sessionId: 'offline' } as const
    inbox.observe({ binding, controlsChanged: true, awaitingApproval: true })
    expect(await inbox.read()).toEqual({ items: [], unavailableBindings: [binding] })
    inbox.observe({ binding, controlsChanged: true, awaitingApproval: false })
    expect(await inbox.read()).toEqual({ items: [], unavailableBindings: [] })
  })

  it('keeps healthy approvals when another original owner is unreachable', async () => {
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      resume: vi.fn(),
      send: vi.fn(),
      abort: vi.fn(),
      close: vi.fn(),
      onEvent: vi.fn(),
      getSessionControls: async (binding) => {
        if (binding.sessionId === 'offline') {
          throw new Error('owner unavailable')
        }
        return {
          options: [],
          commands: [],
          approvals: [{ id: 'healthy', title: 'Bash', options: [] }]
        }
      }
    }
    const inbox = new NativeSessionApprovalInbox(new Map([['claude', adapter]]))
    const healthy = { agent: 'claude', sessionId: 'healthy' } as const
    const offline = { agent: 'claude', sessionId: 'offline' } as const
    for (const binding of [healthy, offline]) {
      inbox.observe({ binding, controlsChanged: true, awaitingApproval: true })
    }
    await expect(inbox.read()).resolves.toMatchObject({
      items: [{ binding: healthy, approval: { id: 'healthy' } }],
      unavailableBindings: [offline]
    })
    inbox.observe({ binding: healthy, controlsChanged: true, awaitingApproval: false })
    await expect(inbox.read()).resolves.toEqual({ items: [], unavailableBindings: [offline] })
  })
  it('reads background approvals from original owners and removes resolved requests', async () => {
    const getSessionControls = vi.fn(async () => ({
      options: [],
      commands: [],
      approvals: [{ id: 'original', title: 'Bash', options: [] }]
    }))
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      resume: vi.fn(),
      send: vi.fn(),
      abort: vi.fn(),
      close: vi.fn(),
      onEvent: vi.fn(),
      getSessionControls
    }
    const inbox = new NativeSessionApprovalInbox(
      new Map([
        ['claude', adapter],
        ['hermes', adapter]
      ])
    )
    const binding = { agent: 'hermes', sessionId: 'background' } as const
    inbox.observe({ binding, controlsChanged: true, awaitingApproval: true })
    expect(await inbox.read()).toEqual({
      items: [{ binding, approval: { id: 'original', title: 'Bash', options: [] } }],
      unavailableBindings: []
    })
    expect(getSessionControls).toHaveBeenCalledWith(binding)
    inbox.observe({ binding, controlsChanged: true, awaitingApproval: false })
    expect(await inbox.read()).toEqual({ items: [], unavailableBindings: [] })
  })
  it.each([false, true])(
    'does not retain a cancelled request when its pending read fails: %s',
    async (fail) => {
      const binding = { agent: 'claude', sessionId: 'background' } as const
      let release!: () => void
      const wait = new Promise<void>((resolve) => {
        release = resolve
      })
      const adapter: NativeSessionAdapter = {
        capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
        resume: vi.fn(),
        send: vi.fn(),
        abort: vi.fn(),
        close: vi.fn(),
        onEvent: vi.fn(),
        getSessionControls: async () => {
          await wait
          if (fail) {
            throw new Error('owner unavailable after cancellation')
          }
          return {
            options: [],
            commands: [],
            approvals: [{ id: 'stale', title: 'Bash', options: [] }]
          }
        }
      }
      const inbox = new NativeSessionApprovalInbox(new Map([['claude', adapter]]))
      inbox.observe({ binding, controlsChanged: true, awaitingApproval: true })
      const reading = inbox.read()
      inbox.observe({ binding, controlsChanged: true, awaitingApproval: false })
      release()
      expect(await reading).toEqual({ items: [], unavailableBindings: [] })
    }
  )
})
