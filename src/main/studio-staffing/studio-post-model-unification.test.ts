import { expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot,
  type ManagedAgentProfileWrite
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { clearStudioPostModelOverrides } from './studio-post-model-unification'

function fixture(failAt = 0) {
  const agents: ManagedAgentInstance[] = ['one', 'two', 'project'].map((id) => ({
    id,
    system: 'claude',
    displayName: id,
    workspaceId: 'folder',
    workspacePath: '/work',
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }))
  let directory: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    revision: 4,
    roles: [{ id: 'engineer', name: 'Engineer', responsibilities: '' }],
    profiles: agents.map((agent) => ({
      agentId: agent.id,
      revision: 1,
      modelTier: 'strong',
      assignments: [
        {
          projectId: agent.id === 'project' ? 'project' : null,
          roleIds: ['engineer'],
          responsibilities: ''
        }
      ]
    }))
  }
  let attempts = 0
  const save = vi.fn((input: ManagedAgentProfileWrite) => {
    if (++attempts === failAt) {
      throw new Error('disk_unavailable')
    }
    directory = {
      ...directory,
      revision: directory.revision + 1,
      profiles: directory.profiles.map((profile) => {
        if (profile.agentId !== input.agentId) {
          return profile
        }
        if (profile.revision !== input.expectedRevision) {
          throw new Error('profile_conflict')
        }
        const { modelTier: _old, ...rest } = profile
        return { ...rest, revision: profile.revision + 1 }
      })
    }
    return directory
  })
  return {
    save,
    store: {
      getManagedAgentDirectory: () => directory,
      getManagedAgentInstances: () => agents,
      saveManagedAgentProfile: save
    }
  }
}

it('clears only reviewed group holders with the original synchronous profile owner', () => {
  const f = fixture()
  expect(
    clearStudioPostModelOverrides(f.store, { roleId: 'engineer', expectedRevision: 4 })
  ).toEqual({ cleared: 2, failed: false })
  expect(f.save.mock.calls.map(([input]) => input.agentId)).toEqual(['one', 'two'])
  expect(
    f.store.getManagedAgentDirectory().profiles.find((profile) => profile.agentId === 'project')
      ?.modelTier
  ).toBe('strong')
})

it('rejects stale previews before any write', () => {
  const f = fixture()
  expect(() =>
    clearStudioPostModelOverrides(f.store, { roleId: 'engineer', expectedRevision: 3 })
  ).toThrow('studio_model_preview_stale')
  expect(f.save).not.toHaveBeenCalled()
})

it('rejects extra input rather than accepting unreviewed configuration', () => {
  const f = fixture()
  expect(() =>
    clearStudioPostModelOverrides(f.store, {
      roleId: 'engineer',
      expectedRevision: 4,
      model: 'unreviewed'
    })
  ).toThrow()
  expect(f.save).not.toHaveBeenCalled()
})

it('returns confirmed partial progress and does not retry failed writes', () => {
  const f = fixture(2)
  expect(
    clearStudioPostModelOverrides(f.store, { roleId: 'engineer', expectedRevision: 4 })
  ).toEqual({ cleared: 1, failed: true })
  expect(f.save).toHaveBeenCalledTimes(2)
})
