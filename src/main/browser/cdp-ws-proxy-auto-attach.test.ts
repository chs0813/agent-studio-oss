import { describe, it, expect, vi } from 'vitest'
import { CdpWsProxy } from './cdp-ws-proxy'
import {
  connect,
  createMockWebContents,
  getSendCommandCalls,
  sendAndReceive
} from './cdp-ws-proxy-test-harness'

vi.mock('electron', () => ({
  webContents: { fromId: vi.fn() }
}))

describe('CdpWsProxy Target.setAutoAttach', () => {
  // Why: the guest debugger outlives the helper, so a child target held for a debugger that left
  // would hang its page; agent-browser 0.39 asks for that hold and the proxy must not pass it on.
  it('never asks the shared guest debugger to hold new targets', async () => {
    const mock = createMockWebContents()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock implements every WebContents member the proxy calls.
    const proxy = new CdpWsProxy(mock.webContents as never)
    const client = await connect(await proxy.start())

    const response = await sendAndReceive(client, {
      id: 91,
      method: 'Target.setAutoAttach',
      params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }
    })

    expect(response.error).toBeUndefined()
    const call = getSendCommandCalls(mock).find(([method]) => method === 'Target.setAutoAttach')
    expect(call?.[1]).toMatchObject({
      autoAttach: true,
      flatten: true,
      waitForDebuggerOnStart: false
    })
    client.close()
    await proxy.stop()
  })
})
