import { afterEach, describe, expect, it, vi } from 'vitest'
import { withCanaryDeadline, type CanaryScope } from './native-artifact-canary-lifecycle'

describe('artifact canary deadline', () => {
  afterEach(() => vi.useRealTimers())

  it('cleans up successful work and closes retained send guards', async () => {
    const cleanup = vi.fn()
    let retained: CanaryScope | undefined
    expect(
      await withCanaryDeadline(1000, async (scope) => {
        retained = scope
        scope.onCleanup(cleanup)
        return 'receipt'
      })
    ).toBe('receipt')
    expect(cleanup).toHaveBeenCalledOnce()
    expect(() => retained?.checkpoint()).toThrow('canary_execution_closed')
  })

  it('times out during setup and fences a late setup completion', async () => {
    vi.useFakeTimers()
    let finishSetup: (() => void) | undefined
    const setup = new Promise<void>((resolve) => {
      finishSetup = resolve
    })
    const send = vi.fn()
    const cleanup = vi.fn()
    const result = withCanaryDeadline(10, async (scope) => {
      scope.onCleanup(cleanup)
      await setup
      scope.checkpoint()
      send()
    })
    const assertion = expect(result).rejects.toThrow('canary_global_timeout')
    await vi.advanceTimersByTimeAsync(11)
    await assertion
    finishSetup?.()
    await vi.runAllTimersAsync()
    expect(send).not.toHaveBeenCalled()
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('cleans partial setup when initialization fails', async () => {
    const cleanup = vi.fn()
    await expect(
      withCanaryDeadline(1000, async (scope) => {
        scope.onCleanup(cleanup)
        throw new Error('setup_failed')
      })
    ).rejects.toThrow('setup_failed')
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('attempts every cleanup and refuses a success receipt on cleanup failure', async () => {
    const cleanup = vi.fn()
    await expect(
      withCanaryDeadline(1000, async (scope) => {
        scope.onCleanup(cleanup)
        scope.onCleanup(() => {
          throw new Error('private_detail')
        })
        return 'receipt'
      })
    ).rejects.toThrow('canary_cleanup_unconfirmed')
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('rejects late cleanup registration after the scope closes', async () => {
    let retained: CanaryScope | undefined
    await withCanaryDeadline(1000, async (scope) => {
      retained = scope
    })
    expect(() => retained?.onCleanup(vi.fn())).toThrow('canary_execution_closed')
  })
})
