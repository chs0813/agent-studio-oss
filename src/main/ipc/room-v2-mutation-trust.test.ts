import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  webContents: { fromId: vi.fn() }
}))

type Handler = (event: unknown, args?: unknown) => unknown

/** Every Room channel that changes durable state or authority; reads stay open by design. */
const MUTATING_CHANNELS = [
  'roomV2:findSessionLocation',
  'roomV2:reviewRecovery',
  'roomV2:previewQuotaRecovery',
  'roomV2:resumeQuotaDelivery',
  'roomV2:recoverReply',
  'roomV2:abandonDelivery',
  'roomV2:createRoom',
  'roomV2:updateRoom',
  'roomV2:duplicateRoom',
  'roomV2:setMember',
  'roomV2:issueGrant',
  'roomV2:revokeGrant',
  'roomV2:decideMentionGrant',
  'studioApprovals:decide',
  'studioApprovals:claudeAiConnectorGrant',
  'roomV2:appendMessage',
  'roomV2:deliverMessage',
  'roomV2:markRead'
]

function roomEvent(input: { subframe?: boolean; destroyed?: boolean } = {}) {
  const mainFrame = { frame: 'main' }
  const sender = {
    id: 7,
    isDestroyed: () => input.destroyed === true,
    getType: () => 'window',
    getURL: () => 'file:///Applications/studio/index.html',
    mainFrame
  }
  return { sender, senderFrame: input.subframe ? { frame: 'child' } : mainFrame }
}

describe('Room mutation trust boundary', () => {
  const handlers = new Map<string, Handler>()

  beforeEach(async () => {
    vi.clearAllMocks()
    setTrustedBrowserRendererWebContentsId(null)
    handlers.clear()
    const electron = await import('electron')
    vi.mocked(electron.ipcMain.handle).mockImplementation((channel, handler) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Captured Electron handlers are invoked solely with the minimal sender trust fixtures below.
      handlers.set(channel, handler as Handler)
    })
    const { registerRoomV2Handlers } = await import('./room-v2')
    registerRoomV2Handlers(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Registration reads only managed agents; every trusted mutation stops at runtime readiness.
      { getManagedAgentInstances: () => [] } as never,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The not-ready runtime fixture prevents any call beyond getStatus.
      {
        // Why not ready: the guard must be what refuses the untrusted call, so whatever a trusted
        // call reaches behind it reports the room runtime as unavailable instead.
        getStatus: () => ({ ready: false, legacyImport: null, errorCode: null })
      } as never
    )
  })

  it('refuses every mutating channel for a subframe sender', () => {
    for (const channel of MUTATING_CHANNELS) {
      const handler = handlers.get(channel)
      expect(handler, channel).toBeTypeOf('function')
      expect(() => handler?.(roomEvent({ subframe: true }), {}), channel).toThrow(
        'ipc_untrusted_renderer'
      )
    }
  })

  it('refuses a sender whose window is already destroyed', () => {
    for (const channel of MUTATING_CHANNELS) {
      expect(() => handlers.get(channel)?.(roomEvent({ destroyed: true }), {}), channel).toThrow(
        'ipc_untrusted_renderer'
      )
    }
  })

  it('lets a trusted top frame past the guard', () => {
    for (const channel of MUTATING_CHANNELS) {
      expect(() => handlers.get(channel)?.(roomEvent(), {}), channel).not.toThrow(
        'ipc_untrusted_renderer'
      )
    }
  })
})
