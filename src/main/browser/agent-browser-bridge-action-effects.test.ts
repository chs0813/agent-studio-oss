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
import { runReportingActionEffects } from './agent-browser-action-effects-scope'
import {
  mockBrowserManager,
  mockWebContents,
  overrideBridgeWebContentsLookup,
  resetAgentBrowserBridgeMocks
} from './agent-browser-bridge-test-harness'

overrideBridgeWebContentsLookup(AgentBrowserBridge.prototype, webContentsFromIdMock)

function answerWith(commands: string[][]): void {
  execFileMock.mockImplementation(
    (_bin: string, args: string[], _opts: unknown, cb: (...a: unknown[]) => void) => {
      const command = args.slice(args.indexOf('--json') + 1)
      const name = args.find((arg) => ['snapshot', 'click'].includes(arg)) ?? ''
      commands.push(command.length > 0 ? command : [name])
      const data =
        name === 'snapshot'
          ? { snapshot: { kind: 'unchanged', baseRevision: 1, revision: 2 } }
          : { clicked: '@e2' }
      cb(null, JSON.stringify({ success: true, data }), '')
    }
  )
}

function readyGuest(): ReturnType<typeof mockWebContents> & {
  isLoadingMainFrame: () => boolean
  executeJavaScriptInIsolatedWorld: () => Promise<boolean>
} {
  return Object.assign(mockWebContents(100), {
    isLoadingMainFrame: () => false,
    executeJavaScriptInIsolatedWorld: async () => true
  })
}

describe('AgentBrowserBridge action effects', () => {
  beforeEach(() => {
    resetAgentBrowserBridgeMocks({
      webContentsFromIdMock,
      existsSyncMock,
      readFileSyncMock,
      stdinWrites,
      cdpWsProxyInstances: CdpWsProxyMock.instances
    })
    webContentsFromIdMock.mockReturnValue(readyGuest())
  })

  it('adds effects to an agent action and leaves anyone else’s result untouched', async () => {
    const commands: string[][] = []
    answerWith(commands)
    const bridge = new AgentBrowserBridge(mockBrowserManager())
    bridge.setActiveTab(100)

    await expect(bridge.click('@e2')).resolves.toEqual({ clicked: '@e2' })
    const plainCommands = commands.length

    const result = await runReportingActionEffects(() => bridge.click('@e2'))

    expect(result).toMatchObject({ clicked: '@e2', effects: { page: 'unchanged', settled: true } })
    // The first agent action takes the baseline reading, acts, then reads the delta.
    expect(commands.length - plainCommands).toBeGreaterThanOrEqual(2)
  })

  it('skips effects for a command that opts out, even from an agent', async () => {
    answerWith([])
    const bridge = new AgentBrowserBridge(mockBrowserManager())
    bridge.setActiveTab(100)

    const result = await runReportingActionEffects(() =>
      bridge.goto('https://example.com', undefined, undefined, { reportEffects: false })
    )

    expect(result).not.toHaveProperty('effects')
  })

  it('takes a fresh baseline after the agent snapshots', async () => {
    const commands: string[][] = []
    answerWith(commands)
    const bridge = new AgentBrowserBridge(mockBrowserManager())
    bridge.setActiveTab(100)

    await runReportingActionEffects(() => bridge.click('@e2'))
    const afterFirst = commands.length
    await runReportingActionEffects(() => bridge.click('@e2'))
    const secondAction = commands.length - afterFirst
    await bridge.snapshot()
    const beforeThird = commands.length
    await runReportingActionEffects(() => bridge.click('@e2'))

    // With a baseline the action needs only click + delta; after a snapshot it re-baselines.
    expect(secondAction).toBe(2)
    expect(commands.length - beforeThird).toBe(3)
  })
})
