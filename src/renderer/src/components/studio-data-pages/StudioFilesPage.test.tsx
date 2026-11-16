// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StudioFilesPage } from './StudioFilesPage'
import type { StudioFileRoot } from './studio-file-catalog'
const mocks = vi.hoisted(() => ({
  roots: vi.fn(),
  context: vi.fn(),
  read: vi.fn(),
  upload: vi.fn(),
  preview: vi.fn()
}))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values?: Record<string, string | number>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => String(values?.[key] ?? key))
}))
vi.mock('./studio-file-runtime', () => ({
  loadStudioFileRoots: mocks.roots,
  studioFileContext: mocks.context,
  studioFileUploadContext: () => ({ context: mocks.context(), assertCurrent: () => {} }),
  studioFilePath: (root: { path: string }, parts: string[]) => [root.path, ...parts].join('/'),
  isStudioFileSegment: (part: string) =>
    !!part && !['.', '..'].includes(part) && !/[\\/\0]/.test(part)
}))
vi.mock('@/runtime/runtime-file-mutation-client', () => ({ readRuntimeDirectory: mocks.read }))
vi.mock('@/runtime/runtime-file-import-client', () => ({
  importExternalPathsToRuntime: mocks.upload
}))
vi.mock('@/runtime/runtime-file-read-client', () => ({ readRuntimeFilePreview: mocks.preview }))
const original = window.api
const root: StudioFileRoot = {
  id: 'folder:public',
  path: '/studio/公共',
  displayName: 'Public',
  executionHostId: 'local',
  repoId: null,
  kind: 'public'
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.roots.mockResolvedValue([root])
  mocks.context.mockReturnValue({ worktreeId: root.id })
  mocks.read.mockResolvedValue([
    { name: '品牌', isDirectory: true, isSymlink: false },
    { name: 'link', isDirectory: true, isSymlink: true },
    { name: 'asset.txt', isDirectory: false, isSymlink: false }
  ])
  mocks.preview.mockResolvedValue({ content: 'read-only fixture', isBinary: false })
})
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
it('browses only children of the registered root and blocks symbolic-link navigation', async () => {
  render(<StudioFilesPage />)
  await screen.findByRole('button', { name: '品牌' })
  expect(screen.getByRole('button', { name: 'Parent directory' }).hasAttribute('disabled')).toBe(
    true
  )
  expect(screen.getByRole('button', { name: 'link' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '品牌' }))
  await waitFor(() =>
    expect(mocks.read).toHaveBeenLastCalledWith({ worktreeId: root.id }, '/studio/公共/品牌')
  )
})
it('uploads through the original no-clobber importer and preserves failed outcomes', async () => {
  const pick = vi.fn(async () => '/selected/asset.txt')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { shell: { pickAttachment: pick } }
  })
  mocks.upload.mockResolvedValue({
    results: [{ sourcePath: '/selected/asset.txt', status: 'failed', reason: 'denied' }]
  })
  render(<StudioFilesPage />)
  await screen.findByRole('button', { name: 'asset.txt' })
  fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
  await waitFor(() =>
    expect(mocks.upload).toHaveBeenCalledWith(
      { worktreeId: root.id },
      ['/selected/asset.txt'],
      '/studio/公共',
      { assertCurrent: expect.any(Function) }
    )
  )
  expect((await screen.findByRole('status')).textContent).toBe('Imported 0; skipped or failed 1.')
})
it('allows refresh after a catalog error instead of becoming permanently busy', async () => {
  mocks.roots.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
  render(<StudioFilesPage />)
  await screen.findByRole('alert')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Refresh' }).hasAttribute('disabled')).toBe(false)
  )
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findAllByText('No ready Studio directories registered.')
  expect(screen.queryByText('This directory is empty.')).toBeNull()
})
it('previews files as text without executing or editing their content', async () => {
  render(<StudioFilesPage />)
  await screen.findByRole('button', { name: 'asset.txt' })
  fireEvent.click(screen.getByRole('button', { name: 'asset.txt' }))
  expect(await screen.findByText('read-only fixture')).toBeTruthy()
  expect(mocks.preview).toHaveBeenCalledWith({ worktreeId: root.id }, '/studio/公共/asset.txt')
  expect(mocks.upload).not.toHaveBeenCalled()
})
