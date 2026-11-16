import { describe, expect, it } from 'vitest'
import type { Repo } from '../../shared/repo-types'
import { planStudioProjectFolders } from './studio-project-folder-reconcile'

const root = '/Docs/Agent Studio/项目'
const repo = (id: string, path: string, extra: Partial<Repo> = {}): Repo => ({
  id,
  path,
  displayName: id,
  badgeColor: '#000',
  addedAt: 0,
  ...extra
})

describe('planStudioProjectFolders', () => {
  it('mounts new child folders and skips tracked ones', () => {
    const plan = planStudioProjectFolders({
      root,
      children: [`${root}/a`, `${root}/b`],
      repos: [repo('a', `${root}/a`)]
    })
    expect(plan.add).toEqual([`${root}/b`])
    expect(plan.remove).toEqual([])
  })

  it('removes a mounted project whose folder is gone, but not projects elsewhere or remote', () => {
    const gone = repo('gone', `${root}/gone`)
    const plan = planStudioProjectFolders({
      root,
      children: [],
      repos: [
        gone,
        repo('elsewhere', '/code/elsewhere'),
        repo('nested', `${root}/x/nested`),
        repo('ssh', `${root}/ssh`, { connectionId: 'host-1' })
      ]
    })
    expect(plan.remove).toEqual([gone])
  })
})
