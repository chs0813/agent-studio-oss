import { expect, it, vi } from 'vitest'
import { registerWorkflowV2AuthoringHandlers } from './workflow-v2-authoring'

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
)
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, input: unknown) => Promise<unknown>) =>
      handlers.set(name, handler)
  }
}))
vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: () => {
    throw new Error('untrusted_renderer')
  }
}))

it.each(['workflow:v2SaveDraft', 'workflow:v2Publish', 'workflow:v2CreateFromTemplate'])(
  'guards %s before any authoring operation',
  async (channel) => {
    const service = { saveDraft: vi.fn(), publish: vi.fn(), createFromTemplate: vi.fn() }
    registerWorkflowV2AuthoringHandlers(service)
    const handler = handlers.get(channel)
    if (!handler) {
      throw new Error('missing workflow authoring handler')
    }
    await expect(handler({}, {})).rejects.toThrow('untrusted_renderer')
    expect(service.saveDraft).not.toHaveBeenCalled()
    expect(service.publish).not.toHaveBeenCalled()
    expect(service.createFromTemplate).not.toHaveBeenCalled()
  }
)
