import { afterEach, expect, it, vi } from 'vitest'
import type { TuiAgent } from '../../shared/tui-agent'
import type { SubprocessHandle } from './session-subprocess-handle'
import { TerminalHost } from './terminal-host'

vi.mock('../pty-descendant-termination', () => ({
  killWithDescendantSweep: vi.fn(async () => {})
}))

const IDLE_MS = 30 * 60 * 1000
const hosts: TerminalHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()))
  vi.restoreAllMocks()
})

async function fixture(launchAgent?: TuiAgent) {
  let now = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  let emitData: (data: string) => void = () => {}
  let emitExit: (code: number) => void = () => {}
  const confirmShellForeground = vi.fn(async () => true)
  const subprocess: SubprocessHandle = {
    pid: 999999,
    getForegroundProcess: () => 'zsh',
    confirmShellForeground,
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(() => emitExit(0)),
    forceKill: vi.fn(() => emitExit(137)),
    terminateOwnedTree: () => 'unavailable',
    signal: vi.fn(),
    onData: (callback) => {
      emitData = callback
    },
    onExit: (callback) => {
      emitExit = callback
    },
    dispose: vi.fn()
  }
  const reaped = vi.fn()
  const host = new TerminalHost({ spawnSubprocess: () => subprocess, onSessionReaped: reaped })
  hosts.push(host)
  const options = {
    sessionId: 'idle-shell',
    cols: 80,
    rows: 24,
    launchAgent,
    streamClient: { onData: vi.fn(), onExit: vi.fn() }
  }
  const attached = await host.createOrAttach(options)
  return {
    host,
    subprocess,
    reaped,
    confirmShellForeground,
    detach: () => host.detach(options.sessionId, attached.attachToken),
    attach: () => host.createOrAttach(options),
    advance: (ms: number) => {
      now += ms
    },
    input: () => host.write(options.sessionId, 'pwd\n'),
    output: () => emitData('output\r\n')
  }
}

it('reaps an unattached prompt after thirty minutes through normal session teardown', async () => {
  const f = await fixture()
  f.detach()
  f.advance(IDLE_MS)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).toHaveBeenCalledOnce()
  expect(f.host.listSessions()).toEqual([])
  expect(f.reaped).toHaveBeenCalledWith('idle-shell')
})

it('keeps terminals with an attached tab', async () => {
  const f = await fixture()
  f.advance(IDLE_MS)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).not.toHaveBeenCalled()
  expect(f.confirmShellForeground).not.toHaveBeenCalled()
})

it('keeps a foreground child even when there has been no output', async () => {
  const f = await fixture()
  f.detach()
  f.advance(IDLE_MS)
  f.confirmShellForeground.mockResolvedValue(false)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).not.toHaveBeenCalled()
})

it('keeps the terminal when its process owner cannot prove the shell is alone', async () => {
  const f = await fixture()
  f.detach()
  f.advance(IDLE_MS)
  f.subprocess.confirmShellForeground = undefined
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).not.toHaveBeenCalled()
})

it('keeps a shell before the thirty minute threshold', async () => {
  const f = await fixture()
  f.detach()
  f.advance(IDLE_MS - 1)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).not.toHaveBeenCalled()
  expect(f.confirmShellForeground).not.toHaveBeenCalled()
})

it.each(['input', 'output'] as const)('restarts the quiet period on %s', async (activity) => {
  const f = await fixture()
  f.detach()
  f.advance(IDLE_MS - 1)
  f[activity]()
  f.advance(IDLE_MS - 1)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).not.toHaveBeenCalled()
  f.advance(1)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).toHaveBeenCalledOnce()
})

it('keeps an Agent terminal', async () => {
  const f = await fixture('codex')
  f.detach()
  f.advance(IDLE_MS)
  await f.host.reapIdleDetachedSessions()
  expect(f.subprocess.kill).not.toHaveBeenCalled()
})

it.each(['input', 'output', 'attach'] as const)(
  'rechecks %s after the process inspection',
  async (activity) => {
    const f = await fixture()
    f.detach()
    f.advance(IDLE_MS)
    let finish: (value: boolean) => void = () => {}
    f.confirmShellForeground.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const reaping = f.host.reapIdleDetachedSessions()
    f.advance(1)
    await f[activity]()
    finish(true)
    await reaping
    expect(f.subprocess.kill).not.toHaveBeenCalled()
  }
)
