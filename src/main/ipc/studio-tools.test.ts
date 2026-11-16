import { beforeEach, expect, it, vi } from 'vitest'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'
import { NativeMcpSources } from '../studio-tools/native-mcp-sources'

const mocks = vi.hoisted(() => ({ handle: vi.fn(), read: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('../studio-external-agents/external-agent-readiness', () => ({
  readExternalAgentReadiness: mocks.read
}))
import { registerStudioToolsHandlers } from './studio-tools'

beforeEach(() => {
  vi.clearAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
})

it('rejects an untrusted renderer before reading even credential presence', () => {
  const sources = new NativeMcpSources()
  const inventory = vi.spyOn(sources, 'inventory')
  const register = vi.spyOn(sources, 'register')
  const save = vi.fn()
  registerStudioToolsHandlers({ saveManagedAgentProfile: save }, sources)
  const handler = mocks.handle.mock.calls.find(
    ([name]) => name === 'studioTools:externalAgentStatus'
  )?.[1]
  expect(handler).toBeTypeOf('function')
  expect(() => handler({ sender: { id: 8 }, senderFrame: {} })).toThrow('ipc_untrusted_renderer')
  expect(mocks.read).not.toHaveBeenCalled()
  for (const channel of ['mcpInventory', 'registerMcpServer', 'saveMcpDistribution']) {
    const operation = mocks.handle.mock.calls.find(
      ([name]) => name === `studioTools:${channel}`
    )?.[1]
    expect(() => operation({ sender: { id: 8 }, senderFrame: {} }, {})).toThrow(
      'ipc_untrusted_renderer'
    )
  }
  expect(inventory).not.toHaveBeenCalled()
  expect(register).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it('returns only the original readiness DTO to the trusted main frame', () => {
  registerStudioToolsHandlers()
  const handler = mocks.handle.mock.calls.find(
    ([name]) => name === 'studioTools:externalAgentStatus'
  )?.[1]
  const mainFrame = {}
  const event = {
    sender: {
      id: 7,
      mainFrame,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file:///studio/index.html'
    },
    senderFrame: mainFrame
  }
  const result = { providerId: 'grokbot', enabled: false }
  mocks.read.mockReturnValue(result)
  expect(handler(event)).toBe(result)
  expect(mocks.read).toHaveBeenCalledOnce()
})
