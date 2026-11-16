import { expect, it } from 'vitest'
import { selectStudioFileRoots } from './studio-file-catalog'
const option = {
  id: 'folder:public',
  displayName: 'Public',
  path: '/studio/公共',
  repoId: null,
  executionHostId: 'local'
}
it('projects only ready registered folders and matching original Agent bindings', () => {
  const folders = [
    {
      id: 'public',
      folderPath: option.path,
      isArchived: false,
      studioSetup: 'ready' as const,
      studioOwner: { kind: 'public' as const, id: 'public' }
    }
  ]
  const agent = {
    id: 'repo::/agent',
    displayName: 'Agent',
    path: '/agent',
    repoId: 'repo',
    executionHostId: 'ssh:server'
  }
  expect(
    selectStudioFileRoots([agent, option], folders, [
      { workspaceId: agent.id, workspacePath: agent.path }
    ]).map((item) => item.kind)
  ).toEqual(['public', 'agent'])
  expect(selectStudioFileRoots([option], [{ ...folders[0], studioSetup: 'failed' }], [])).toEqual(
    []
  )
  expect(selectStudioFileRoots([option], [{ ...folders[0], isArchived: true }], [])).toEqual([])
})
it('does not turn a stale Agent path or unowned folder into a file root', () => {
  expect(
    selectStudioFileRoots([option], [], [{ workspaceId: option.id, workspacePath: '/other' }])
  ).toEqual([])
  expect(
    selectStudioFileRoots(
      [{ ...option, executionHostId: undefined }],
      [],
      [{ workspaceId: option.id, workspacePath: option.path }]
    )
  ).toEqual([])
})
