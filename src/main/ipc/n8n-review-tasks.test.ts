import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerN8nReviewTaskHandlers } from './n8n-review-tasks'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'
const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input?: unknown) => unknown>()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, input?: unknown) => unknown) =>
      handlers.set(name, handler)
  }
}))
beforeEach(() => {
  handlers.clear()
  setTrustedBrowserRendererWebContentsId(10)
  registerN8nReviewTaskHandlers(null)
})
describe('review task product IPC trust boundary', () => {
  it('does not accept iframe or foreign renderer task controls', () => {
    for (const handler of handlers.values()) {
      expect(() => handler({ senderFrame: null, sender: { mainFrame: {} } }, {})).toThrow(
        'ipc_untrusted_renderer'
      )
    }
  })
  it('registers only scoped product operations, with no renderer reviewer impersonation', () => {
    expect([...handlers.keys()]).toEqual([
      'n8nEngine:reviewTasks:options',
      'n8nEngine:reviewTasks:list',
      'n8nEngine:reviewTasks:create',
      'n8nEngine:reviewTasks:resume'
    ])
  })
})
