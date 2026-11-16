import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { ManagedAgentProfileWriteSchema } from '../../shared/managed-agent-directory-types'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { StudioOrganizationAdmin } from '../studio-tickets/studio-organization-admin'
import { departmentDirectory } from '../studio-tickets/studio-ticket.fixture'
import { setPostTier } from './studio-post-tier'

function fixture(thinkTank = false) {
  let directory = departmentDirectory()
  directory.modelTiers = { codex: { strong: 'gpt-6.1-sol', standard: 'gpt-standard' } }
  directory.organizationUnits = directory.organizationUnits?.map((unit) =>
    unit.id === 'dev'
      ? { ...unit, function: thinkTank ? 'think_tank' : null }
      : { ...unit, leadRoleId: thinkTank ? null : 'chief' }
  )
  directory.roles.push({
    id: 'chief',
    name: 'Chief',
    responsibilities: '',
    organizationUnitId: 'root'
  })
  directory.profiles[0]?.assignments[0]?.roleIds.push('chief')
  const agents: ManagedAgentInstance[] = ['lead', 'eng', 'other'].map((id) => ({
    id,
    displayName: id,
    system: 'codex',
    workspaceId: 'test',
    workspacePath: null,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }))
  const organization = createStudioOrganizationReader({
    getManagedAgentDirectory: () => directory,
    getManagedAgentInstances: () => agents
  })
  const admin = new StudioOrganizationAdmin({
    directory: () => directory,
    organization,
    saveStructure: () => {
      throw new Error('unexpected structure write')
    }
  })
  const setAgentTier = vi.fn((agentId, tier) => {
    const profile = directory.profiles.find((profile) => profile.agentId === agentId)
    const write = ManagedAgentProfileWriteSchema.parse({
      agentId,
      modelTier: tier,
      expectedRevision: profile?.revision ?? 0,
      assignments: profile?.assignments ?? []
    })
    directory = {
      ...directory,
      profiles: directory.profiles.map((profile) =>
        profile.agentId === agentId
          ? { ...profile, modelTier: write.modelTier ?? undefined, revision: profile.revision + 1 }
          : profile
      )
    }
  })
  return {
    authorize: (id: string) => admin.authorize(id),
    directory: () => directory,
    organization,
    staffing: { setAgentTier }
  }
}
const input = { roleId: 'dev-eng', agentId: 'eng', tier: 'strong' }
describe('post holder tier configuration', () => {
  for (const thinkTank of [false, true]) {
    it(`allows ${thinkTank ? 'think tank moderator' : 'chief'} and exposes configured tier and model`, () => {
      const f = fixture(thinkTank)
      expect(setPostTier(f, 'lead', input)).toMatchObject({
        modelTier: 'strong',
        model: 'gpt-6.1-sol',
        changed: true
      })
      expect(f.organization().roles.find((role) => role.id === 'dev-eng')?.holders).toEqual([
        expect.objectContaining({ agentId: 'eng', modelTier: 'strong', model: 'gpt-6.1-sol' })
      ])
      expect(setPostTier(f, 'lead', input)).toMatchObject({ changed: false })
      expect(f.staffing.setAgentTier).toHaveBeenCalledTimes(1)
      expect(
        f.directory().profiles.find((profile) => profile.agentId === 'lead')?.modelTier
      ).toBeUndefined()
    })
  }
  it('denies ordinary holders and agents who do not hold the requested post', () => {
    const f = fixture()
    expect(() => setPostTier(f, 'eng', input)).toThrow('studio_organization_admin_denied')
    expect(() => setPostTier(f, 'lead', { ...input, agentId: 'other' })).toThrow(
      'studio_post_tier_holder_missing'
    )
    expect(() => setPostTier(f, 'lead', { ...input, tier: 'light' })).toThrow(
      'studio_post_tier_model_unconfigured'
    )
    expect(f.staffing.setAgentTier).not.toHaveBeenCalled()
  })
})
