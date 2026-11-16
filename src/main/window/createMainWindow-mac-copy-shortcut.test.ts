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

import { createMainWindow } from './createMainWindow'
import { resetExpectedTeardownStateForTest } from '../crash-reporting/expected-teardown-state'
import { browserWindowMock, resetMainWindowMocks } from './createMainWindow-test-harness'
import { isMacAppCopyInput } from './main-window-visual-lifecycle'

function keyDown(
  code: string,
  key: string,
  mods: Partial<Record<'meta' | 'control' | 'alt' | 'shift', boolean>>
): Electron.Input {
  return {
    type: 'keyDown',
    code,
    key,
    meta: false,
    control: false,
    alt: false,
    shift: false,
    isAutoRepeat: false,
    isComposing: false,
    location: 0,
    modifiers: [],
    ...mods
  }
}

function mountWindow() {
  const handlers: Record<string, (...args: unknown[]) => void> = {}
  const webContents = {
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers[event] = handler
    }),
    setZoomLevel: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    invalidate: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    send: vi.fn()
  }
  const instance = {
    webContents,
    on: vi.fn(),
    isDestroyed: vi.fn(() => false),
    isMaximized: vi.fn(() => true),
    isFullScreen: vi.fn(() => false),
    getSize: vi.fn(() => [1200, 800]),
    setSize: vi.fn(),
    setWindowButtonPosition: vi.fn(),
    maximize: vi.fn(),
    show: vi.fn(),
    loadFile: vi.fn(() => Promise.resolve()),
    loadURL: vi.fn(() => Promise.resolve())
  }
  browserWindowMock.mockImplementation(function () {
    return instance
  })
  createMainWindow(null)
  return { handlers, webContents }
}

describe('macOS Cmd+C routing', () => {
  beforeEach(() => {
    resetMainWindowMocks()
    resetExpectedTeardownStateForTest()
  })

  it('matches only plain Cmd+C on macOS', () => {
    const isDarwin = process.platform === 'darwin'
    expect(isMacAppCopyInput(keyDown('KeyC', 'c', { meta: true }))).toBe(isDarwin)
    expect(isMacAppCopyInput(keyDown('KeyC', 'c', { meta: true, shift: true }))).toBe(false)
    expect(isMacAppCopyInput(keyDown('KeyC', 'c', { control: true }))).toBe(false)
    expect(isMacAppCopyInput(keyDown('KeyV', 'v', { meta: true }))).toBe(false)
  })

  it.runIf(process.platform === 'darwin')('sends Cmd+C to the main renderer copy action', () => {
    const { handlers, webContents } = mountWindow()
    const preventDefault = vi.fn()
    handlers['before-input-event']({ preventDefault }, keyDown('KeyC', 'c', { meta: true }))
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(webContents.send).toHaveBeenCalledWith('ui:appMenuSelectionAction', 'copy')
  })

  it.runIf(process.platform === 'darwin')('leaves Ctrl+C to the terminal interrupt path', () => {
    const { handlers, webContents } = mountWindow()
    handlers['before-input-event'](
      { preventDefault: vi.fn() },
      keyDown('KeyC', 'c', { control: true })
    )
    expect(webContents.send).not.toHaveBeenCalledWith('ui:appMenuSelectionAction', 'copy')
  })
})
