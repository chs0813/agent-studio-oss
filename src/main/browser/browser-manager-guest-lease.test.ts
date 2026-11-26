import { beforeEach, describe, expect, it, vi } from 'vitest'

const browserMocks = vi.hoisted(() => ({
  appGetPathMock: vi.fn(() => '/downloads'),
  shellOpenExternalMock: vi.fn(),
  browserWindowFromWebContentsMock: vi.fn(),
  menuBuildFromTemplateMock: vi.fn(),
  webContentsFromIdMock: vi.fn(),
  screenGetCursorScreenPointMock: vi.fn(() => ({ x: 0, y: 0 })),
  openPopupWithOriginBarMock: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: browserMocks.appGetPathMock },
  BrowserWindow: { fromWebContents: browserMocks.browserWindowFromWebContentsMock },
  clipboard: { writeText: vi.fn() },
  shell: { openExternal: browserMocks.shellOpenExternalMock },
  Menu: { buildFromTemplate: browserMocks.menuBuildFromTemplateMock },
  screen: { getCursorScreenPoint: browserMocks.screenGetCursorScreenPointMock },
  webContents: { fromId: browserMocks.webContentsFromIdMock }
}))

vi.mock('./popup-origin-bar-window', () => ({
  openPopupWithOriginBar: browserMocks.openPopupWithOriginBarMock
}))

import { browserManager } from './browser-manager'

function createGuest(id: number) {
  return {
    id,
    isDestroyed: vi.fn(() => false),
    getType: vi.fn(() => 'webview'),
    setBackgroundThrottling: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    openDevTools: vi.fn()
  }
}

describe('browserManager guest throttling lease', () => {
  beforeEach(() => {
    browserMocks.webContentsFromIdMock.mockReset()
  })

  it('leaves a freshly attached guest throttleable', () => {
    const guest = createGuest(301)
    browserManager.attachGuestPolicies(guest as never)
    expect(guest.setBackgroundThrottling).not.toHaveBeenCalled()
  })

  it('keeps the guest active until the last overlapping owner releases', () => {
    const guest = createGuest(302)
    browserMocks.webContentsFromIdMock.mockReturnValue(guest)

    const releaseCommand = browserManager.holdGuestActive(guest.id)
    const releaseStream = browserManager.holdGuestActive(guest.id)
    expect(guest.setBackgroundThrottling).toHaveBeenCalledTimes(1)
    expect(guest.setBackgroundThrottling).toHaveBeenLastCalledWith(false)

    releaseCommand()
    releaseCommand()
    expect(guest.setBackgroundThrottling).toHaveBeenCalledTimes(1)

    releaseStream()
    expect(guest.setBackgroundThrottling).toHaveBeenCalledTimes(2)
    expect(guest.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
  })

  it('returns a no-op release for a guest that is gone', () => {
    browserMocks.webContentsFromIdMock.mockReturnValue(null)
    expect(() => browserManager.holdGuestActive(999)()).not.toThrow()

    const destroyed = { ...createGuest(303), isDestroyed: vi.fn(() => true) }
    browserMocks.webContentsFromIdMock.mockReturnValue(destroyed)
    browserManager.holdGuestActive(destroyed.id)()
    expect(destroyed.setBackgroundThrottling).not.toHaveBeenCalled()
  })
})
