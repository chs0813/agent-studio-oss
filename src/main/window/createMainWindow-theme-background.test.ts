import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () =>
  (await import('./createMainWindow-test-harness')).electronModuleMock()
)
vi.mock('@electron-toolkit/utils', async () =>
  (await import('./createMainWindow-test-harness')).electronToolkitUtilsMock()
)
vi.mock('./macos-tahoe-release', async () =>
  (await import('./createMainWindow-test-harness')).macosTahoeReleaseMock()
)
vi.mock('../app-icon', async () => (await import('./createMainWindow-test-harness')).appIconMock())
vi.mock('../browser/browser-manager', async () =>
  (await import('./createMainWindow-test-harness')).browserManagerMock()
)
vi.mock('../browser/browser-route-session-runtime', async () => ({
  browserRouteSessionRegistry: {
    isAllowedPartition: (await import('./createMainWindow-test-harness')).routePartitionAllowedMock
  },
  browserRouteWebContentsRegistry: {
    attachGuest: (await import('./createMainWindow-test-harness')).attachRouteGuestMock
  }
}))
vi.mock('../browser/browser-client-page-renderer-runtime', async () => {
  const harness = await import('./createMainWindow-test-harness')
  return {
    attachBrowserClientPageRenderer: harness.attachClientPageRendererMock,
    retireBrowserClientPageRenderer: harness.retireClientPageRendererMock
  }
})

import { nativeTheme } from 'electron'
import type { GlobalSettings } from '../../shared/global-settings-types'
import {
  DOCUMENT_DARK_BACKGROUND,
  DOCUMENT_LIGHT_BACKGROUND
} from '../../shared/document-appearance'
import { createMainWindow } from './createMainWindow'
import {
  browserWindowMock,
  resetMainWindowMocks,
  withPlatform
} from './createMainWindow-test-harness'

describe('createMainWindow theme background', () => {
  beforeEach(() => {
    resetMainWindowMocks()
    const webContents = {
      on: vi.fn(),
      setZoomLevel: vi.fn(),
      setBackgroundThrottling: vi.fn(),
      invalidate: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      send: vi.fn(),
      isDevToolsOpened: vi.fn(),
      openDevTools: vi.fn(),
      closeDevTools: vi.fn(),
      id: 1
    }
    browserWindowMock.mockImplementation(function () {
      return {
        webContents,
        on: vi.fn(),
        isDestroyed: vi.fn(() => false),
        isMaximized: vi.fn(() => false),
        isFullScreen: vi.fn(() => false),
        getSize: vi.fn(() => [1200, 800]),
        getBounds: vi.fn(() => ({ x: 10, y: 20, width: 1000, height: 700 })),
        setSize: vi.fn(),
        setWindowButtonPosition: vi.fn(),
        maximize: vi.fn(),
        show: vi.fn(),
        loadFile: vi.fn(() => Promise.resolve()),
        loadURL: vi.fn(() => Promise.resolve())
      }
    })
  })

  it.each([
    ['system', true, DOCUMENT_DARK_BACKGROUND],
    ['system', false, DOCUMENT_LIGHT_BACKGROUND],
    ['light', true, DOCUMENT_LIGHT_BACKGROUND],
    ['dark', false, DOCUMENT_DARK_BACKGROUND]
  ] as const)(
    'uses the saved %s theme when the system dark bit is %s',
    (theme, systemPrefersDark, backgroundColor) => {
      ;(nativeTheme as { shouldUseDarkColors: boolean }).shouldUseDarkColors = systemPrefersDark
      withPlatform('linux', () =>
        createMainWindow({
          getUI: () => ({}),
          getSettings: () => ({ theme, windowBackgroundBlur: false }) as GlobalSettings,
          updateUI: vi.fn()
        } as never)
      )
      expect(browserWindowMock.mock.calls[0]?.[0].backgroundColor).toBe(backgroundColor)
    }
  )
})
