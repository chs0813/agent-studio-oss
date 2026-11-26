import { expect, it, vi } from 'vitest'
import { AutomationService } from './service'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

/** A store whose database closes when the app quits; every read after that throws. */
function closingStore() {
  let open = true
  const read = <T>(value: T) => {
    if (!open) {
      throw new Error('database is not open')
    }
    return value
  }
  const store = {
    listAutomationRuns: () => read([]),
    getWorkflowRuns: () => read([]),
    listAutomations: () => read([])
  }
  return { store, close: () => (open = false) }
}

it('a scheduling pass still running at quit ends quietly once its database is closed', async () => {
  const { store, close } = closingStore()
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  const reconcile = vi.fn(async () => gate)
  const rejections: unknown[] = []
  const onRejection = (reason: unknown) => rejections.push(reason)
  process.on('unhandledRejection', onRejection)
  try {
    const service = new AutomationService(store as never, {
      tickMs: 60_000,
      n8nWorkflowDispatcher: { reconcile } as never
    })
    service.start()
    service.setRendererReady()
    await vi.waitFor(() => expect(reconcile).toHaveBeenCalled())
    service.stop()
    close()
    release()
    await new Promise((resolve) => setTimeout(resolve, 20))
    service.setRendererReady()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(rejections).toEqual([])
    expect(reconcile).toHaveBeenCalledTimes(1)
  } finally {
    process.off('unhandledRejection', onRejection)
  }
})
