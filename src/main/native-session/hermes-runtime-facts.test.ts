import { describe, expect, it } from 'vitest'
import { HermesGatewayAdapter } from './hermes-gateway'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

class ObservedHermes extends HermesGatewayAdapter {
  model: unknown
  readonly calls: string[] = []
  readonly modelCommands: unknown[] = []
  readonly creationRequests: Record<string, unknown>[] = []
  readonly workspaceRequests: Record<string, unknown>[] = []

  applyConfiguredWorkspace(binding: NativeSessionBinding): Promise<void> {
    return this.applyWorkspace(binding)
  }

  applyConfiguredModel(binding: NativeSessionBinding): Promise<void> {
    return this.applyModel(binding)
  }

  protected override async ensureConnected(): Promise<void> {
    this.calls.push('connect')
  }

  protected override async request(
    method: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    this.calls.push(method)
    if (method === 'slash.exec') {
      this.modelCommands.push(params.command)
    }
    if (method === 'session.create') {
      this.creationRequests.push(params)
    }
    if (method === 'session.cwd.set') {
      this.workspaceRequests.push(params)
    }
    return method === 'session.create'
      ? {
          session_id: 'created-runtime',
          stored_session_id: 'created-a',
          info: { model: this.model }
        }
      : method === 'session.resume'
        ? { session_id: 'runtime-a', info: { model: this.model } }
        : {}
  }
}

describe('Hermes runtime observations', () => {
  it('sets the selected workspace on the resumed native runtime before execution', async () => {
    const adapter = new ObservedHermes()
    const binding = { agent: 'hermes' as const, sessionId: 'stored', cwd: '/selected/worktree' }
    await adapter.resume(binding)
    expect(adapter.workspaceRequests).toEqual([])
    await adapter.applyConfiguredWorkspace(binding)
    expect(adapter.workspaceRequests).toEqual([
      { session_id: 'runtime-a', cwd: '/selected/worktree' }
    ])
    await adapter.close()
  })
  it('passes the native picker provider and model separately at creation', async () => {
    const adapter = new ObservedHermes()
    await adapter.createSession({
      agent: 'hermes',
      sessionId: 'new',
      model: '["agent-gateway","agent-gateway-auto"]'
    })
    expect(adapter.creationRequests).toEqual([
      { cols: 96, source: 'desktop', model: 'agent-gateway-auto', provider: 'agent-gateway' }
    ])
    await adapter.close()
  })
  it('passes provider and model separately when applying a native picker value', async () => {
    const adapter = new ObservedHermes()
    await adapter.applyConfiguredModel({
      agent: 'hermes',
      sessionId: 'stored',
      model: '["agent-gateway","agent-gateway-auto"]'
    })
    expect(adapter.modelCommands).toEqual([
      '/model agent-gateway-auto --provider agent-gateway --session'
    ])
    await adapter.close()
  })
  it('keeps a reported creation model when warm resume reuses the already-open conversation', async () => {
    const adapter = new ObservedHermes()
    adapter.model = 'created-model'
    const created = await adapter.createSession({
      agent: 'hermes',
      sessionId: 'new',
      model: 'configured'
    })
    expect(adapter.getRuntimeFacts(created.providerSessionId)).toMatchObject({
      source: 'session.create',
      model: 'created-model'
    })
    const before = [...adapter.calls]
    await adapter.resume({ agent: 'hermes', sessionId: created.providerSessionId })
    expect(adapter.getRuntimeFacts(created.providerSessionId)?.source).toBe('session.create')
    expect(adapter.calls).toEqual([...before, 'connect'])
    await adapter.close()
  })
  it('reads only a reported resume model without connecting, configuring, or guessing', async () => {
    const adapter = new ObservedHermes()
    expect(adapter.getRuntimeFacts('session-a')).toBeNull()
    expect(adapter.calls).toEqual([])
    adapter.model = ' actual-model '
    await adapter.resume({ agent: 'hermes', sessionId: 'session-a', model: 'configured-alias' })
    const beforeRead = [...adapter.calls]
    expect(adapter.getRuntimeFacts('session-a')).toMatchObject({
      sessionId: 'session-a',
      source: 'session.resume',
      model: 'actual-model',
      modelProvider: null,
      approvalPolicy: null,
      sandbox: null
    })
    expect(adapter.getRuntimeFacts('other-session')).toBeNull()
    adapter.getRuntimeFacts('session-a')!.model = 'mutated'
    expect(adapter.getRuntimeFacts('session-a')?.model).toBe('actual-model')
    expect(adapter.calls).toEqual(beforeRead)
    await adapter.close()
    expect(adapter.getRuntimeFacts('session-a')).toBeNull()
  })

  it.each([undefined, null, '', '   ', 42, { name: 'not-a-model' }])(
    'does not replace an unavailable model %j with the requested alias',
    async (model) => {
      const adapter = new ObservedHermes()
      adapter.model = model
      await adapter.resume({ agent: 'hermes', sessionId: 'session-a', model: 'configured-alias' })
      expect(adapter.getRuntimeFacts('session-a')).toMatchObject({ model: null, sandbox: null })
      await adapter.close()
    }
  )
})
