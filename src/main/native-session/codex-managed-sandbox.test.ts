import { codexThreadBrowserEnvConfig } from './codex-thread-browser-env'
import { describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'
import { resolveManagedAgentInstance } from './managed-agent-role-context'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const store = {
  getManagedAgentInstances: () => [
    {
      id: 'readonly',
      system: 'codex',
      codexSandboxMode: 'read-only' as const,
      providerSession: { id: 'private-thread' }
    },
    { id: 'native-default', system: 'codex' }
  ]
}

class PolicyAdapter extends CodexAppServerAdapter {
  readonly rpc = vi.fn(
    async (method: string, _params: Record<string, unknown>): Promise<unknown> =>
      method === 'turn/start' ? { turn: { id: 'turn-1' } } : { thread: { id: 'new-thread' } }
  )
  protected override async ensureConnected(): Promise<void> {}
  protected override request(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.rpc(method, params)
  }
}

function adapter() {
  return new PolicyAdapter({
    resolveSandboxMode: (binding) => resolveManagedAgentInstance(store, binding)?.codexSandboxMode
  })
}

describe('fixed managed Codex native sandbox', () => {
  it.each(['private-thread', 'room-thread', 'workflow-thread'])(
    'consumes the same fixed Agent policy in %s without copying it to bindings',
    async (sessionId) => {
      const subject = adapter()
      const binding: NativeSessionBinding = {
        agent: 'codex',
        managedAgentId: 'readonly',
        sessionId
      }
      await subject.createSession(binding)
      await subject.send(binding, 'read')
      expect(subject.rpc).toHaveBeenCalledWith('thread/start', {
        config: codexThreadBrowserEnvConfig({}),
        sandbox: 'read-only',
        approvalPolicy: 'on-request'
      })
      expect(subject.rpc).toHaveBeenCalledWith('thread/resume', {
        threadId: sessionId,
        config: codexThreadBrowserEnvConfig({ sessionId: sessionId }),
        excludeTurns: true,
        sandbox: 'read-only',
        approvalPolicy: 'on-request'
      })
      expect(subject.rpc).toHaveBeenCalledWith('turn/start', {
        threadId: sessionId,
        input: [{ type: 'text', text: 'read', text_elements: [] }],
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        // Managed Agents follow the thinking level rule: non-Opus models run on high.
        effort: 'high'
      })
    }
  )

  it('runs a native-default Agent with full access in the same adapter', async () => {
    const subject = adapter()
    await subject.createSession({ agent: 'codex', managedAgentId: 'readonly', sessionId: '' })
    const binding = {
      agent: 'codex' as const,
      managedAgentId: 'native-default',
      sessionId: 'default-thread'
    }
    await subject.createSession(binding)
    await subject.send(binding, 'ordinary')
    expect(subject.rpc).toHaveBeenCalledWith('thread/start', {
      config: codexThreadBrowserEnvConfig({})
    })
    expect(subject.rpc).toHaveBeenCalledWith('thread/resume', {
      threadId: 'default-thread',
      config: codexThreadBrowserEnvConfig({ sessionId: 'default-thread' }),
      excludeTurns: true
    })
    expect(subject.rpc).toHaveBeenLastCalledWith('turn/start', {
      threadId: 'default-thread',
      approvalsReviewer: 'auto_review',
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'dangerFullAccess' },
      effort: 'high',
      input: [{ type: 'text', text: 'ordinary', text_elements: [] }]
    })
  })

  it('reuses durable private session lookup when a legacy binding has no Agent id', async () => {
    const subject = adapter()
    await subject.resume({ agent: 'codex', sessionId: 'private-thread' })
    expect(subject.rpc).toHaveBeenCalledWith('thread/resume', {
      threadId: 'private-thread',
      config: codexThreadBrowserEnvConfig({ sessionId: 'private-thread' }),
      excludeTurns: true,
      sandbox: 'read-only',
      approvalPolicy: 'on-request'
    })
  })

  it('does not attach another Agent policy to unmanaged sessions', async () => {
    const subject = adapter()
    await subject.resume({ agent: 'codex', sessionId: 'unmanaged' })
    expect(subject.rpc).toHaveBeenCalledExactlyOnceWith('thread/resume', {
      threadId: 'unmanaged',
      config: codexThreadBrowserEnvConfig({ sessionId: 'unmanaged' }),
      excludeTurns: true
    })
  })

  it('retains read-only on reacquiring an existing writer', async () => {
    const subject = adapter()
    subject.rpc.mockRejectedValueOnce(new Error('Thread already has an active writer'))
    const binding = {
      agent: 'codex' as const,
      managedAgentId: 'readonly',
      sessionId: 'room-thread'
    }
    await subject.resume(binding)
    expect(subject.rpc).toHaveBeenCalledWith('thread/read', {
      threadId: 'room-thread',
      includeTurns: false
    })
    await subject.send(binding, 'read')
    expect(subject.rpc).toHaveBeenNthCalledWith(3, 'thread/resume', {
      threadId: 'room-thread',
      config: codexThreadBrowserEnvConfig({ sessionId: 'room-thread' }),
      excludeTurns: true,
      sandbox: 'read-only',
      approvalPolicy: 'on-request'
    })
  })
})
