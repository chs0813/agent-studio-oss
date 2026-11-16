import { describe, expect, it, vi } from 'vitest'
import { createStudioOrganizationRpcOwner } from './studio-organization-rpc-owner'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'

const directory: ManagedAgentDirectorySnapshot = {
  schemaVersion: 1,
  revision: 8,
  roles: [],
  profiles: [],
  projects: []
}
const role = {
  name: 'Configurable role',
  responsibilities: 'User-defined work',
  expectedRevision: 8
}

function source() {
  return {
    getManagedAgentDirectory: vi.fn(() => directory),
    getManagedAgentInstances: vi.fn(() => []),
    saveManagedAgentRole: vi.fn(() => directory),
    saveManagedAgentProfile: vi.fn(() => directory),
    saveManagedAgentStructure: vi.fn(() => directory),
    saveManagedAgentOrganization: vi.fn(() => directory)
  }
}

describe('Studio organization RPC desktop owner lifecycle', () => {
  it('does not fabricate an owner before store initialization or after store shutdown', () => {
    let current: ReturnType<typeof source> | null = null
    const owner = createStudioOrganizationRpcOwner(() => current)
    expect(owner.readStudioOrganization()).toBeNull()
    expect(owner.getStudioOrganizationDirectoryOwner()).toBeNull()
    current = source()
    expect(owner.readStudioOrganization()).toMatchObject({ directoryRevision: 8 })
    expect(owner.getStudioOrganizationDirectoryOwner()?.saveRole(role)).toBe(directory)
    expect(current.saveManagedAgentRole).toHaveBeenCalledExactlyOnceWith(role)
    current = null
    expect(owner.readStudioOrganization()).toBeNull()
    expect(owner.getStudioOrganizationDirectoryOwner()).toBeNull()
  })

  it('resolves reads and writes from the replacement host store instead of retaining an old owner', () => {
    const previous = source()
    let current = previous
    const owner = createStudioOrganizationRpcOwner(() => current)
    owner.readStudioOrganization()
    current = source()
    owner.readStudioOrganization()
    owner.getStudioOrganizationDirectoryOwner()?.saveRole(role)
    expect(previous.getManagedAgentDirectory).toHaveBeenCalledTimes(1)
    expect(previous.saveManagedAgentRole).not.toHaveBeenCalled()
    expect(current.getManagedAgentDirectory).toHaveBeenCalledTimes(1)
    expect(current.saveManagedAgentRole).toHaveBeenCalledExactlyOnceWith(role)
  })
})
