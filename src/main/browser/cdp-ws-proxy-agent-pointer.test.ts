import { expect, it, vi } from 'vitest'
import { CdpWsProxy } from './cdp-ws-proxy'
import { connect, createMockWebContents, sendAndReceive } from './cdp-ws-proxy-test-harness'

vi.mock('electron', () => ({
  webContents: { fromId: vi.fn() }
}))

it('shows the agent pointer before a root-session mouse input reaches the page', async () => {
  const mock = createMockWebContents()
  const order: string[] = []
  mock.webContents.debugger.sendCommand.mockImplementation(async (method, params) => {
    order.push(`page:${String(params?.type ?? method)}`)
    return {}
  })
  const showAgentPointer = vi.fn(async (input: { type?: unknown }) => {
    order.push(`pointer:${String(input.type)}`)
  })
  const proxy = new CdpWsProxy(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock implements every WebContents member the proxy calls.
    mock.webContents as never,
    async () => () => {},
    showAgentPointer
  )
  const client = await connect(await proxy.start())
  order.length = 0

  await sendAndReceive(client, {
    id: 61,
    method: 'Input.dispatchMouseEvent',
    params: { type: 'mouseMoved', x: 5, y: 6 }
  })

  expect(showAgentPointer).toHaveBeenCalledWith({ type: 'mouseMoved', x: 5, y: 6 })
  expect(order).toEqual(['pointer:mouseMoved', 'page:mouseMoved'])
  client.close()
  await proxy.stop()
})
