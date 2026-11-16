// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  copyFile: vi.fn(async () => {}),
  copyPath: vi.fn(),
  paste: vi.fn(async () => 2)
}))

vi.mock('@/store', () => ({
  useAppStore: (select: (state: { keybindings: Record<string, never> }) => unknown) =>
    select({ keybindings: {} })
}))
vi.mock('@/lib/shortcut-platform', () => ({ getShortcutPlatform: () => 'darwin' }))
vi.mock('./project-folder-file-actions', () => ({
  copyProjectEntryFile: mocks.copyFile,
  copyProjectEntryPath: mocks.copyPath,
  pasteIntoProjectFolder: mocks.paste,
  revealProjectEntry: vi.fn()
}))

import { useProjectFolderShortcuts } from './ProjectFolderEntryMenu'
import type { ProjectFolderEntryRef } from './project-folder-file-actions'

const entry = { path: '/p/a.md', relativePath: 'a.md', isDirectory: false }
const scope = { worktreeId: 'wt', root: '/p', owner: undefined }
const mod = navigator.userAgent.includes('Mac') ? { metaKey: true } : { ctrlKey: true }
const onRename = vi.fn()
const onDelete = vi.fn()
const onPasted = vi.fn()

function Probe({ focused }: { focused: ProjectFolderEntryRef | null }) {
  const onKeyDown = useProjectFolderShortcuts({
    scope,
    dirPath: '/p',
    focusedEntry: () => focused,
    onPasted,
    onRename,
    onDelete
  })
  return <div data-testid="home" tabIndex={-1} onKeyDown={onKeyDown} />
}

describe('useProjectFolderShortcuts', () => {
  afterEach(cleanup)
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('routes F2, delete, copy and path copy to the focused entry', () => {
    const home = render(<Probe focused={entry} />).getByTestId('home')
    fireEvent.keyDown(home, { key: 'F2', code: 'F2' })
    expect(onRename).toHaveBeenCalledWith(entry)
    fireEvent.keyDown(home, { key: 'Backspace', code: 'Backspace', metaKey: true })
    expect(onDelete).toHaveBeenCalledWith(entry)
    fireEvent.keyDown(home, { key: 'c', code: 'KeyC', ...mod })
    expect(mocks.copyFile).toHaveBeenCalledWith(scope, entry)
  })

  it('pastes into the shown folder with nothing focused, and reloads after', async () => {
    const home = render(<Probe focused={null} />).getByTestId('home')
    fireEvent.keyDown(home, { key: 'v', code: 'KeyV', ...mod })
    expect(mocks.paste).toHaveBeenCalledWith(scope, '/p')
    await vi.waitFor(() => expect(onPasted).toHaveBeenCalled())
    fireEvent.keyDown(home, { key: 'F2', code: 'F2' })
    expect(onRename).not.toHaveBeenCalled()
  })
})
