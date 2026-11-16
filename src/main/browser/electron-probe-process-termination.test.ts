import { ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signalProcessTree } from '../../shared/child-process/process-tree-termination'
import { terminateProcessTree } from './electron-probe-process-termination'

vi.mock('../../shared/child-process/process-tree-termination', () => ({
  signalProcessTree: vi.fn()
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(signalProcessTree).mockResolvedValue(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function childWithPid(): ChildProcess {
  const child = new ChildProcess()
  Object.defineProperty(child, 'pid', { value: 424242 })
  return child
}

describe('owned Electron probe termination', () => {
  it('does not address a process tree before a child has a pid', async () => {
    await terminateProcessTree(new ChildProcess())
    expect(signalProcessTree).not.toHaveBeenCalled()
  })

  it('routes Windows termination through the shared ownership gate', async () => {
    vi.stubGlobal('process', { ...process, platform: 'win32' })
    const child = childWithPid()
    const pending = terminateProcessTree(child)
    await vi.runAllTimersAsync()
    await pending
    expect(signalProcessTree).toHaveBeenCalledExactlyOnceWith(child)
  })

  it('preserves the POSIX TERM grace period followed by KILL', async () => {
    vi.stubGlobal('process', { ...process, platform: 'linux' })
    const child = childWithPid()
    const pending = terminateProcessTree(child)
    await vi.runAllTimersAsync()
    await pending
    expect(vi.mocked(signalProcessTree).mock.calls).toEqual([
      [child, 'SIGTERM'],
      [child, 'SIGKILL']
    ])
  })

  it('stops escalation when the shared gate cannot signal the owned tree', async () => {
    vi.stubGlobal('process', { ...process, platform: 'darwin' })
    vi.mocked(signalProcessTree).mockResolvedValue(false)
    const child = childWithPid()
    await terminateProcessTree(child)
    expect(signalProcessTree).toHaveBeenCalledExactlyOnceWith(child, 'SIGTERM')
  })
})
