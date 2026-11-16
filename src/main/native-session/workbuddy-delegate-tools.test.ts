import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { WorkBuddyDelegateTools } from './workbuddy-delegate-tools'

const binding = {
  agent: 'workbuddy',
  sessionId: 'native-sid',
  managedAgentId: 'stable-position',
  cwd: '/test'
}
function fixture(signal?: AbortSignal) {
  const execute = vi.fn<NativeSessionToolSet['execute']>(async () => ({
    success: true,
    text: 'reply'
  }))
  const tools: NativeSessionToolSet = {
    signal,
    namespaceKey: 'room-owner',
    definitions: [
      { name: 'room_get_context', description: 'Read context', inputSchema: { type: 'object' } }
    ],
    execute
  }
  const host = new WorkBuddyDelegateTools(() => binding)
  const request = vi.fn(async (_method: string, _params: Record<string, unknown>) => ({}))
  async function register() {
    await host.register(tools, request)
    const payload = request.mock.calls[0][1].tools
    if (!Array.isArray(payload)) {
      throw new Error('definitions missing')
    }
    return {
      sessionId: '',
      toolCallId: 'native-call',
      toolId: payload[0].id,
      input: { message: 'hello' }
    }
  }
  return { host, tools, execute, request, register }
}
describe('WorkBuddy delegates reuse the shared owner and turn fences', () => {
  it('coalesces concurrent registration and rejects competing tool sets', async () => {
    const f = fixture()
    let release!: () => void
    const request = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    const first = f.host.register(f.tools, request)
    const second = f.host.register(f.tools, request)
    await expect(f.host.register({ ...f.tools }, request)).rejects.toThrow(
      'native_tool_binding_conflict'
    )
    expect(request).toHaveBeenCalledOnce()
    release()
    await Promise.all([first, second])
  })
  it('retains stable qualified identities through SDK reload without weakening native approvals', async () => {
    const f = fixture()
    await f.register()
    const other = new WorkBuddyDelegateTools(() => binding)
    await other.register(f.tools, f.request)
    expect(f.request.mock.calls[0]).toEqual(f.request.mock.calls[1])
    expect(f.request.mock.calls[0][1]).toMatchObject({
      sessionId: binding.sessionId,
      changeType: 'added',
      tools: [expect.objectContaining({ requiresApproval: true })]
    })
    f.host.clear()
    other.clear()
  })
  it('denies idle, wrong-session and unregistered-tool calls; accepts the original SDK blank SID only on its active owner', async () => {
    const f = fixture()
    const call = await f.register()
    await expect(f.host.call(call)).resolves.toHaveProperty('status', 'error')
    f.host.begin('exact-turn')
    await expect(f.host.call({ ...call, sessionId: 'other-sid' })).resolves.toHaveProperty(
      'status',
      'error'
    )
    await expect(f.host.call({ ...call, toolId: 'foreign-tool' })).resolves.toHaveProperty(
      'status',
      'error'
    )
    await expect(f.host.call(call)).resolves.toEqual({ status: 'success', output: 'reply' })
    expect(f.execute).toHaveBeenCalledOnce()
    expect(f.execute.mock.calls[0][0]).toMatchObject({ binding, turnId: 'exact-turn' })
    f.host.clear()
  })
  it('deduplicates a native call and rejects reuse with changed arguments', async () => {
    const f = fixture()
    const call = await f.register()
    f.host.begin('turn')
    await Promise.all([f.host.call(call), f.host.call(call)])
    await expect(f.host.call({ ...call, input: { changed: true } })).resolves.toMatchObject({
      status: 'error',
      error: { message: 'native_tool_call_conflict' }
    })
    expect(f.execute).toHaveBeenCalledOnce()
    f.host.clear()
  })
  it.each(['cancel', 'revoke', 'close'])(
    'invalidates running execution and delayed callbacks on %s',
    async (action) => {
      const controller = new AbortController()
      const f = fixture(controller.signal)
      const call = await f.register()
      f.host.begin('turn')
      await f.host.call(call)
      const isCurrent = f.execute.mock.calls[0][0].isCurrent
      expect(isCurrent()).toBe(true)
      if (action === 'revoke') {
        controller.abort()
      } else if (action === 'close') {
        f.host.clear()
      } else {
        f.host.end()
      }
      expect(isCurrent()).toBe(false)
      await expect(f.host.call(call)).resolves.toHaveProperty('status', 'error')
      expect(f.execute).toHaveBeenCalledOnce()
      f.host.clear()
    }
  )
  it('allows retry after native registration fails without retaining a stale owner', async () => {
    const f = fixture()
    f.request.mockRejectedValueOnce(new Error('native-rejected'))
    await expect(f.host.register(f.tools, f.request)).rejects.toThrow('native-rejected')
    await f.register()
    f.host.clear()
  })
})
