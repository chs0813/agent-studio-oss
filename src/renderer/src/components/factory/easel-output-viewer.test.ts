import type { WorkspaceFilePreviewPlan } from '@/lib/file-preview'
import { afterEach, expect, it, vi } from 'vitest'
import { openEaselOutputViewer } from './easel-output-viewer'
import type { EaselOutputViewerValue } from '../../../../shared/media/easel-output-viewer'

const mocks = vi.hoisted(() => ({
  state: {
    activeWorktreeId: 'wt-1',
    getKnownWorktreeById: vi.fn(() => ({ path: '/workspace' })),
    openFile: vi.fn()
  },
  doc: vi.fn((): WorkspaceFilePreviewPlan => ({
    status: 'browser-tab',
    url: 'file:///workspace/outputs/docs/report.html',
    title: 'report.html'
  })),
  runtime: vi.fn((): string | null => null),
  connection: vi.fn((): string | null | undefined => null)
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => mocks.state } }))
vi.mock('@/lib/file-preview', () => ({ openFileInBrowserTab: mocks.doc }))
vi.mock('@/lib/worktree-runtime-owner', () => ({
  getRuntimeEnvironmentIdForWorktree: mocks.runtime
}))
vi.mock('@/lib/connection-owner-resolution', () => ({
  getConnectionIdForFileFromState: mocks.connection
}))
afterEach(() => {
  vi.clearAllMocks()
  mocks.state.activeWorktreeId = 'wt-1'
  mocks.state.getKnownWorktreeById.mockReturnValue({ path: '/workspace' })
  mocks.runtime.mockReturnValue(null)
  mocks.connection.mockReturnValue(null)
})
const target: EaselOutputViewerValue = {
  kind: 'output_viewer',
  path: 'outputs/docs/report.html',
  format: 'html',
  workspacePath: '/workspace',
  filePath: '/workspace/outputs/docs/report.html',
  worktreeId: 'wt-1'
}
it('opens a complete JSON snapshot in the existing editor without a browser or inline text transfer', () => {
  openEaselOutputViewer(
    {
      ...target,
      format: 'text',
      path: 'outputs/history.json',
      filePath: '/workspace/outputs/history.json'
    },
    'wt-1'
  )
  expect(mocks.doc).not.toHaveBeenCalled()
  expect(mocks.state.openFile).toHaveBeenCalledWith(
    expect.objectContaining({
      filePath: '/workspace/outputs/history.json',
      language: 'json',
      mode: 'edit'
    }),
    { preview: true, suppressActiveRuntimeFallback: true }
  )
})
it('uses the existing local browser preview for HTML and the existing editor for PDF', () => {
  openEaselOutputViewer(target, 'wt-1')
  expect(mocks.doc).toHaveBeenCalledWith({ filePath: target.filePath, worktreeId: 'wt-1' })
  expect(mocks.state.openFile).not.toHaveBeenCalled()
  openEaselOutputViewer(
    {
      ...target,
      format: 'pdf',
      path: 'outputs/docs/report.pdf',
      filePath: '/workspace/outputs/docs/report.pdf'
    },
    'wt-1'
  )
  expect(mocks.state.openFile).toHaveBeenCalledWith(
    expect.objectContaining({
      filePath: '/workspace/outputs/docs/report.pdf',
      worktreeId: 'wt-1',
      runtimeEnvironmentId: null
    }),
    { preview: true, suppressActiveRuntimeFallback: true }
  )
})
it.each(['audio', 'video'] as const)(
  'uses the existing local browser for %s without an editor or file buffer',
  (format) => {
    const path = format === 'audio' ? 'outputs/media/sound.mp3' : 'outputs/media/clip.mp4'
    openEaselOutputViewer({ ...target, path, filePath: `/workspace/${path}`, format }, 'wt-1')
    expect(mocks.doc).toHaveBeenCalledExactlyOnceWith({
      filePath: `/workspace/${path}`,
      worktreeId: 'wt-1'
    })
    expect(mocks.state.openFile).not.toHaveBeenCalled()
  }
)

it('refuses stale workspaces, mismatched paths, SSH and paired owners without local fallback', () => {
  for (const changed of [
    { ...target, worktreeId: 'wt-2' },
    { ...target, workspacePath: '/another' },
    { ...target, filePath: '/workspace/outside.html' }
  ]) {
    expect(() => openEaselOutputViewer(changed, 'wt-1')).toThrow('owner changed')
  }
  mocks.state.activeWorktreeId = 'wt-2'
  expect(() => openEaselOutputViewer(target, 'wt-1')).toThrow('owner changed')
  mocks.state.activeWorktreeId = 'wt-1'
  mocks.connection.mockReturnValue('ssh-a')
  expect(() => openEaselOutputViewer(target, 'wt-1')).toThrow('owner changed')
  mocks.connection.mockReturnValue(undefined)
  expect(() => openEaselOutputViewer(target, 'wt-1')).toThrow('owner changed')
  mocks.connection.mockReturnValue(null)
  mocks.runtime.mockReturnValue('paired-a')
  expect(() => openEaselOutputViewer(target, 'wt-1')).toThrow('owner changed')
  expect(mocks.doc).not.toHaveBeenCalled()
  expect(mocks.state.openFile).not.toHaveBeenCalled()
})

it('reports unavailable native browser creation instead of opening another surface', () => {
  mocks.doc.mockReturnValueOnce({
    status: 'unsupported',
    reason: 'no-channel',
    message: 'Browser previews are unavailable'
  })
  expect(() => openEaselOutputViewer(target, 'wt-1')).toThrow('Browser previews are unavailable')
  expect(mocks.state.openFile).not.toHaveBeenCalled()
})
