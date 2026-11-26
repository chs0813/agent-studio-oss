import { codexThreadBrowserEnvConfig } from './codex-thread-browser-env'
import { describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'
import { codexRuntimeFacts } from './codex-runtime-facts'

const reported = {
  model: 'reported-model',
  modelProvider: 'openai',
  approvalPolicy: 'on-request',
  sandbox: { type: 'workspaceWrite', networkAccess: false, writableRoots: ['/work'] }
}

class ReportedAdapter extends CodexAppServerAdapter {
  readonly rpc = vi.fn(
    async (_method: string, _params: Record<string, unknown>): Promise<unknown> => ({
      thread: { id: 'created' },
      ...reported
    })
  )
  protected override async ensureConnected(): Promise<void> {}
  protected override request(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.rpc(method, params)
  }
  resetConnection(): void {
    this.rejectAll(new Error('test disconnect'))
  }
}

describe('Codex provider-reported runtime facts', () => {
  it('retains start response under the returned ID, not the temporary ID or requested model', async () => {
    const adapter = new ReportedAdapter()
    expect(adapter.getRuntimeFacts('created')).toBeNull()
    expect(adapter.rpc).not.toHaveBeenCalled()
    await adapter.createSession({
      agent: 'codex',
      sessionId: 'temporary',
      model: 'requested-model'
    })
    expect(adapter.getRuntimeFacts('temporary')).toBeNull()
    expect(adapter.getRuntimeFacts('created')).toMatchObject({
      sessionId: 'created',
      source: 'thread/start',
      ...reported
    })
    expect(adapter.rpc).toHaveBeenCalledExactlyOnceWith('thread/start', {
      config: codexThreadBrowserEnvConfig({}),
      model: 'requested-model'
    })
    const copy = adapter.getRuntimeFacts('created')!
    copy.sandbox!.writableRoots?.push('/not-authoritative')
    expect(adapter.getRuntimeFacts('created')?.sandbox?.writableRoots).toEqual(['/work'])
    adapter.resetConnection()
    expect(adapter.getRuntimeFacts('created')).toBeNull()
  })

  it('reports only the resumed session and does not issue extra requests when reading facts', async () => {
    const adapter = new ReportedAdapter()
    await adapter.resume({ agent: 'codex', sessionId: 'session-a' })
    expect(adapter.getRuntimeFacts('session-a')).toMatchObject({
      source: 'thread/resume',
      ...reported
    })
    expect(adapter.getRuntimeFacts('session-b')).toBeNull()
    expect(adapter.rpc).toHaveBeenCalledExactlyOnceWith('thread/resume', {
      config: codexThreadBrowserEnvConfig({ sessionId: 'session-a' }),
      threadId: 'session-a',
      excludeTurns: true
    })
  })

  it('does not infer effective policy from thread/read while another writer owns the session', async () => {
    const adapter = new ReportedAdapter()
    adapter.rpc.mockRejectedValueOnce(new Error('Thread already has an active writer'))
    adapter.rpc.mockResolvedValueOnce({ thread: { id: 'session-a', modelProvider: 'openai' } })
    await adapter.resume({ agent: 'codex', sessionId: 'session-a' })
    expect(adapter.getRuntimeFacts('session-a')).toBeNull()
    adapter.rpc.mockResolvedValueOnce({ thread: { id: 'session-a' }, ...reported })
    adapter.rpc.mockResolvedValueOnce({ turn: { id: 'turn-a' } })
    await adapter.send({ agent: 'codex', sessionId: 'session-a' }, 'test')
    expect(adapter.getRuntimeFacts('session-a')).toMatchObject({
      source: 'thread/resume',
      ...reported
    })
  })

  it('keeps absent or malformed facts unconfirmed and strips unrelated provider fields', () => {
    expect(codexRuntimeFacts('a', 'thread/start', { thread: { id: 'a' } })).toBeNull()
    expect(codexRuntimeFacts('a', 'thread/start', { model: 42 })).toBeNull()
    expect(codexRuntimeFacts('a', 'thread/start', { sandbox: { type: 'unknown' } })).toBeNull()
    expect(codexRuntimeFacts('a', 'thread/start', { model: 'only-model' })).toMatchObject({
      model: 'only-model',
      modelProvider: null,
      approvalPolicy: null,
      sandbox: null
    })
    expect(
      codexRuntimeFacts('a', 'thread/start', { model: 'm', cwd: '/work/reported' })
    ).toMatchObject({ cwd: '/work/reported' })
    expect(codexRuntimeFacts('a', 'thread/start', { model: 'm' })).not.toHaveProperty('cwd')
    const facts = codexRuntimeFacts('a', 'thread/start', {
      ...reported,
      authToken: 'not-for-ui',
      sandbox: { ...reported.sandbox, env: { SECRET: 'not-for-ui' } }
    })
    expect(facts).toMatchObject(reported)
    expect(JSON.stringify(facts)).not.toContain('not-for-ui')
  })

  it.each([
    { type: 'readOnly', networkAccess: true },
    { type: 'dangerFullAccess' },
    { type: 'externalSandbox', networkAccess: 'restricted' },
    { type: 'workspaceWrite', writableRoots: ['/work'], excludeSlashTmp: true }
  ])('retains reported sandbox %j without adding undocumented defaults', (sandbox) => {
    expect(codexRuntimeFacts('a', 'thread/resume', { sandbox })?.sandbox).toEqual(sandbox)
  })

  it('keeps granular approval options instead of calling them approval-free', () => {
    const approvalPolicy = {
      granular: { mcp_elicitations: false, rules: true, sandbox_approval: false }
    }
    expect(codexRuntimeFacts('a', 'thread/start', { approvalPolicy })?.approvalPolicy).toEqual(
      approvalPolicy
    )
  })
})
