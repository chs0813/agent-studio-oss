import { describe, it, expect, vi, beforeEach } from 'vitest'

const { execFileMock, webContentsFromIdMock, existsSyncMock, readFileSyncMock, stdinWrites } =
  vi.hoisted(() => ({
    execFileMock: vi.fn(),
    webContentsFromIdMock: vi.fn(),
    existsSyncMock: vi.fn(() => false),
    readFileSyncMock: vi.fn(() => Buffer.from('')),
    stdinWrites: [] as string[]
  }))

vi.mock('child_process', () => ({ execFile: execFileMock }))
vi.mock('fs', () => ({
  existsSync: existsSyncMock,
  readFileSync: readFileSyncMock,
  accessSync: vi.fn(),
  chmodSync: vi.fn(),
  constants: { X_OK: 1 }
}))
vi.mock('os', () => ({ platform: () => 'darwin', arch: () => 'arm64' }))
vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '/app'), getAppPath: vi.fn(() => '/project'), isPackaged: false },
  webContents: { fromId: webContentsFromIdMock }
}))
const { CdpWsProxyMock } = vi.hoisted(() => {
  const instances: unknown[] = []
  const MockClass = vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this.start = vi.fn(async () => 'ws://127.0.0.1:9222')
    this.stop = vi.fn(async () => {})
    this.getPort = vi.fn(() => 9222)
    instances.push(this)
  })
  return { CdpWsProxyMock: Object.assign(MockClass, { instances }) }
})
vi.mock('./cdp-ws-proxy', () => ({ CdpWsProxy: CdpWsProxyMock }))

import { AgentBrowserBridge } from './agent-browser-bridge'
import {
  mockBrowserManager,
  overrideBridgeWebContentsLookup,
  resetAgentBrowserBridgeMocks
} from './agent-browser-bridge-test-harness'

overrideBridgeWebContentsLookup(AgentBrowserBridge.prototype, webContentsFromIdMock)

describe('AgentBrowserBridge guest throttling lease', () => {
  beforeEach(() => {
    resetAgentBrowserBridgeMocks({
      webContentsFromIdMock,
      existsSyncMock,
      readFileSyncMock,
      stdinWrites,
      cdpWsProxyInstances: CdpWsProxyMock.instances
    })
  })

  it('holds only the target guest active for the span of a command, then releases', async () => {
    const events: string[] = []
    const holdGuestActive = vi.fn((id: number) => {
      events.push(`hold:${id}`)
      return () => events.push(`release:${id}`)
    })
    const bridge = new AgentBrowserBridge(
      mockBrowserManager(undefined, undefined, { holdGuestActive })
    )
    bridge.setActiveTab(100)
    execFileMock.mockImplementation(
      (_bin: string, args: string[], _opts: unknown, cb: (...a: unknown[]) => void) => {
        events.push(`exec:${args.includes('snapshot') ? 'snapshot' : 'other'}`)
        cb(null, JSON.stringify({ success: true, data: { snapshot: '...' } }), '')
      }
    )

    await bridge.snapshot()

    expect(events.indexOf('hold:100')).toBeLessThan(events.indexOf('exec:snapshot'))
    expect(events.indexOf('exec:snapshot')).toBeLessThan(events.indexOf('release:100'))
    expect(events.at(-1)).toBe('release:100')
    expect(events.filter((event) => event.startsWith('hold:'))).toHaveLength(1)
  })

  it('releases the lease when the command fails', async () => {
    const release = vi.fn()
    const bridge = new AgentBrowserBridge(
      mockBrowserManager(undefined, undefined, { holdGuestActive: vi.fn(() => release) })
    )
    bridge.setActiveTab(100)
    execFileMock.mockImplementation(
      (_bin: string, args: string[], _opts: unknown, cb: (...a: unknown[]) => void) => {
        if (args.includes('snapshot')) {
          cb(new Error('boom'), '', 'boom')
          return
        }
        cb(null, JSON.stringify({ success: true, data: {} }), '')
      }
    )

    await expect(bridge.snapshot()).rejects.toBeDefined()

    expect(release).toHaveBeenCalledTimes(1)
  })
})
