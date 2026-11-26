import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  execFileMock,
  webContentsFromIdMock,
  existsSyncMock,
  readFileSyncMock,
  lstatSyncMock,
  stdinWrites
} = vi.hoisted(() => ({
  execFileMock: vi.fn(),
  webContentsFromIdMock: vi.fn(),
  existsSyncMock: vi.fn(() => false),
  readFileSyncMock: vi.fn(() => Buffer.from('')),
  lstatSyncMock: vi.fn(),
  stdinWrites: [] as string[]
}))

vi.mock('child_process', () => ({ execFile: execFileMock }))
vi.mock('fs', () => ({
  existsSync: existsSyncMock,
  readFileSync: readFileSyncMock,
  lstatSync: lstatSyncMock,
  accessSync: vi.fn(),
  chmodSync: vi.fn(),
  constants: { X_OK: 1 }
}))
vi.mock('os', () => ({ platform: () => 'darwin', arch: () => 'arm64' }))
vi.mock('electron', () => {
  return {
    app: { getPath: vi.fn(() => '/app'), getAppPath: vi.fn(() => '/project'), isPackaged: false },
    webContents: { fromId: webContentsFromIdMock }
  }
})
const { CdpWsProxyMock } = vi.hoisted(() => {
  const instances: unknown[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const MockClass = vi.fn().mockImplementation(function (this: any, _wc: unknown) {
    this._wc = _wc
    this.start = vi.fn(async () => 'ws://127.0.0.1:9222')
    this.stop = vi.fn(async () => {})
    this.getPort = vi.fn(() => 9222)
    instances.push(this)
  })
  return { CdpWsProxyMock: Object.assign(MockClass, { instances }) }
})

vi.mock('./cdp-ws-proxy', () => ({
  CdpWsProxy: CdpWsProxyMock
}))
vi.mock('./cdp-bridge', () => ({
  BrowserError: class BrowserError extends Error {
    code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  }
}))

import { AgentBrowserBridge } from './agent-browser-bridge'
import {
  createSucceedWith,
  mockBrowserManager,
  mockWebContents,
  overrideBridgeWebContentsLookup,
  resetAgentBrowserBridgeMocks,
  type ExecFileCallback
} from './agent-browser-bridge-test-harness'

overrideBridgeWebContentsLookup(AgentBrowserBridge.prototype, webContentsFromIdMock)

const succeedWith = createSucceedWith(execFileMock, stdinWrites)

describe('AgentBrowserBridge user control', () => {
  let bridge: AgentBrowserBridge

  beforeEach(() => {
    resetAgentBrowserBridgeMocks({
      webContentsFromIdMock,
      existsSyncMock,
      readFileSyncMock,
      stdinWrites,
      cdpWsProxyInstances: CdpWsProxyMock.instances
    })
    lstatSyncMock.mockReset()
    lstatSyncMock.mockReturnValue({})
    bridge = new AgentBrowserBridge(mockBrowserManager())
    bridge.setActiveTab(100)
    webContentsFromIdMock.mockReturnValue(mockWebContents(100))
  })

  it('refuses agent commands on a page the user took over until it is handed back', async () => {
    succeedWith({ snapshot: 'ready' })
    await bridge.setUserControl('tab-1', true)
    expect(bridge.isUserControlled('tab-1')).toBe(true)
    await expect(bridge.snapshot()).rejects.toMatchObject({ code: 'browser_user_in_control' })

    await bridge.setUserControl('tab-1', false)
    expect(await bridge.snapshot()).toMatchObject({ snapshot: 'ready' })
  })

  it('refuses a command that was already queued when the user takes over', async () => {
    let releaseFirst: () => void = () => {}
    execFileMock.mockImplementation(
      (_bin: string, args: string[], _opts: unknown, cb: ExecFileCallback) => {
        if (args.includes('snapshot') && !stdinWrites.includes('held')) {
          stdinWrites.push('held')
          releaseFirst = () =>
            cb(null, JSON.stringify({ success: true, data: { snapshot: 'one' } }), '')
          return { kill: vi.fn() }
        }
        cb(null, JSON.stringify({ success: true, data: { snapshot: 'two' } }), '')
        return { kill: vi.fn() }
      }
    )
    const first = bridge.snapshot()
    await vi.waitFor(() => expect(stdinWrites).toContain('held'))
    const second = bridge.snapshot()
    const taking = bridge.setUserControl('tab-1', true)
    releaseFirst()
    await first.catch(() => {})
    await taking
    await expect(second).rejects.toMatchObject({ code: 'browser_user_in_control' })
  })
})
