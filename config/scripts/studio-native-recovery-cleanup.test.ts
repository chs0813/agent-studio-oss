import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'

vi.mock('./studio-native-recovery-probe', () => ({ ownedDescendants: () => [] }))

afterEach(() => {
  vi.useRealTimers()
})

describe('closeOwnedRecoveryApp', () => {
  it('does not claim the launch pipe closed when the child had already exited', async () => {
    const child = Object.assign(new EventEmitter(), {
      pid: 41,
      exitCode: 0,
      signalCode: null,
      kill: vi.fn()
    })
    const app = { process: () => child, close: vi.fn() }

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This fixture implements the ElectronApplication process and close members exercised by cleanup.
    await expect(closeOwnedRecoveryApp(app as never)).resolves.toEqual({
      pid: 41,
      exitCode: 0,
      signalCode: null,
      forced: false,
      launchPipeClosed: false
    })
    expect(app.close).not.toHaveBeenCalled()
  })

  it('reports an already confirmed clean child exit even when the Playwright pipe stays open', async () => {
    vi.useFakeTimers()
    let exitCode: number | null = null
    const signalCode: NodeJS.Signals | null = null
    const child = Object.assign(new EventEmitter(), {
      pid: 42,
      exitCode,
      signalCode,
      kill: vi.fn()
    })
    const app = {
      process: () => child,
      close: vi.fn(() => {
        queueMicrotask(() => {
          exitCode = 0
          child.exitCode = exitCode
          child.emit('exit', 0, null)
        })
        return new Promise<void>(() => {})
      })
    }

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This fixture implements the ElectronApplication process and close members exercised by cleanup.
    const result = closeOwnedRecoveryApp(app as never)
    await vi.advanceTimersByTimeAsync(5_001)

    await expect(result).resolves.toEqual({
      pid: 42,
      exitCode: 0,
      signalCode: null,
      forced: false,
      launchPipeClosed: false
    })
  })
})
