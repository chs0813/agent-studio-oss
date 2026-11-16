import { expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'

const binding = { agent: 'codex', sessionId: 'original', cwd: '/workspace' }
class Host extends CodexAppServerAdapter {
  response: unknown = { thread: { id: 'original', cwd: '/workspace', status: { type: 'idle' } } }
  calls = vi.fn()
  pendingResume: Promise<void> | undefined
  duringRead: (() => void) | undefined
  own(readOnly = false) {
    this.resumed.add('original')
    if (readOnly) {
      this.readOnlyThreads.add('original')
    }
  }
  loseOwnership() {
    this.resumed.clear()
  }
  override async resume() {
    await this.pendingResume
    this.own()
    return { runtimeSessionId: 'original', messages: [] }
  }
  protected override async request(method: string, params: Record<string, unknown>) {
    this.calls(method, params)
    if (method === 'turn/start') {
      return { turn: { id: 'new-turn' } }
    }
    this.duringRead?.()
    return this.response
  }
}

it.each(['idle', 'active', 'notLoaded', 'systemError'])(
  'uses owning runtime status %s without loading history or resuming',
  async (status) => {
    const host = new Host()
    host.own()
    host.response = { thread: { id: 'original', cwd: '/workspace', status: { type: status } } }
    expect(await host.inspectExecutionState(binding)).toBe(
      status === 'idle' ? 'exited' : status === 'active' ? 'live' : 'unverifiable'
    )
    expect(host.calls.mock.calls).toEqual([
      ['thread/read', { threadId: 'original', includeTurns: false }]
    ])
  }
)

it('refuses historical readers, wrong identities, and ownership lost during the read', async () => {
  const unloaded = new Host()
  expect(await unloaded.inspectExecutionState(binding)).toBe('unverifiable')
  expect(unloaded.calls).not.toHaveBeenCalled()
  const reader = new Host()
  reader.own(true)
  expect(await reader.inspectExecutionState(binding)).toBe('unverifiable')
  expect(reader.calls).not.toHaveBeenCalled()
  const host = new Host()
  host.own()
  expect(await host.inspectExecutionState({ ...binding, cwd: '/other' })).toBe('unverifiable')
  host.duringRead = () => host.loseOwnership()
  expect(await host.inspectExecutionState(binding)).toBe('unverifiable')
})

it('reports a pending send as live before turn/start acknowledges it', async () => {
  const host = new Host()
  host.own()
  let release: (() => void) | undefined
  host.pendingResume = new Promise<void>((resolve) => {
    release = resolve
  })
  const sending = host.send(binding, 'new task')
  expect(await host.inspectExecutionState(binding)).toBe('live')
  expect(host.calls).not.toHaveBeenCalled()
  release?.()
  await sending
  expect(await host.inspectExecutionState(binding)).toBe('live')
})
