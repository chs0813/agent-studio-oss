import { describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { StudioOrganizationAdmin } from './studio-organization-admin'
import { studioJurisdiction } from './studio-organization-jurisdiction'
import { setPostTier } from '../studio-staffing/studio-post-tier'

const profile = (agentId: string, roleIds: string[]) => ({
  agentId,
  revision: 1,
  assignments: [{ projectId: null, roleIds, responsibilities: '' }]
})

/** 总管 over two departments; 开发部 has a sub-team. */
function fixture() {
  const directory: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    revision: 1,
    projects: [],
    modelTiers: { claude: { standard: 'claude-sonnet-5-5', strong: 'claude-opus-5-5' } },
    organizationUnits: [
      { id: 'root', name: '公司', kind: 'group', parentId: null, leadRoleId: 'chief' },
      { id: 'dev', name: '开发部', kind: 'department', parentId: 'root', leadRoleId: 'dev-lead' },
      { id: 'dev-qa', name: '测试组', kind: 'team', parentId: 'dev', leadRoleId: null },
      { id: 'ops', name: '运营部', kind: 'department', parentId: 'root', leadRoleId: 'ops-lead' }
    ],
    roles: [
      { id: 'chief', name: '总管', responsibilities: '', organizationUnitId: 'root' },
      { id: 'dev-lead', name: '开发经理', responsibilities: '', organizationUnitId: 'dev' },
      { id: 'dev-eng', name: '工程师', responsibilities: '', organizationUnitId: 'dev' },
      { id: 'qa', name: '测试', responsibilities: '', organizationUnitId: 'dev-qa' },
      { id: 'ops-lead', name: '运营经理', responsibilities: '', organizationUnitId: 'ops' },
      { id: 'ops-eng', name: '运营', responsibilities: '', organizationUnitId: 'ops' }
    ],
    structurePositions: [],
    profiles: [
      profile('ceo', ['chief']),
      profile('lead', ['dev-lead']),
      profile('eng', ['dev-eng']),
      profile('tester', ['qa']),
      profile('opsLead', ['ops-lead']),
      profile('opsEng', ['ops-eng'])
    ]
  }
  const agents = directory.profiles.map((entry): ManagedAgentInstance => ({
    id: entry.agentId,
    system: 'claude',
    displayName: entry.agentId,
    workspaceId: 'w',
    workspacePath: null,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }))
  const organization = createStudioOrganizationReader({
    getManagedAgentDirectory: () => directory,
    getManagedAgentInstances: () => agents
  })
  const saveStructure = vi.fn(() => directory)
  const admin = new StudioOrganizationAdmin({
    directory: () => directory,
    organization,
    saveStructure
  })
  const setAgentTier = vi.fn()
  const tier = (caller: string, roleId: string, agentId: string) =>
    setPostTier(
      {
        authorize: (id) => admin.authorize(id),
        directory: () => directory,
        organization,
        staffing: { setAgentTier }
      },
      caller,
      { roleId, agentId, tier: 'strong' }
    )
  return { admin, organization, saveStructure, setAgentTier, tier }
}

describe('organization jurisdiction', () => {
  it('gives the 总管 the whole tree and a lead their own unit and its sub-units', () => {
    const f = fixture()
    expect([...studioJurisdiction(f.organization(), 'ceo').unitIds].sort()).toEqual([
      'dev',
      'dev-qa',
      'ops',
      'root'
    ])
    expect([...studioJurisdiction(f.organization(), 'lead').unitIds].sort()).toEqual([
      'dev',
      'dev-qa'
    ])
    expect(studioJurisdiction(f.organization(), 'eng').unitIds.size).toBe(0)
  })

  it('does not widen a post held in one project into organization-wide authority', () => {
    const snapshot = fixture().organization()
    const scoped = {
      ...snapshot,
      agents: snapshot.agents.map((agent) =>
        agent.agentId === 'ceo'
          ? { ...agent, assignments: [{ projectId: 'proj-a', roleIds: ['chief'] }] }
          : agent
      )
    }
    const jurisdiction = studioJurisdiction(scoped, 'ceo')
    expect(jurisdiction.chief).toBe(false)
    expect(jurisdiction.unitIds.size).toBe(0)
  })

  it('keeps the think tank to its own unit', () => {
    const snapshot = fixture().organization()
    const tank = {
      ...snapshot,
      organizationUnits: snapshot.organizationUnits.map((unit) =>
        unit.id === 'dev' ? { ...unit, function: 'think_tank' as const } : unit
      )
    }
    expect([...studioJurisdiction(tank, 'lead').unitIds]).toEqual(['dev'])
  })

  it('allows a lead to act inside their jurisdiction', () => {
    const f = fixture()
    f.admin.execute('studio_appoint', { roleId: 'qa', agentId: 'eng' }, 'lead')
    f.admin.execute(
      'studio_create_post',
      { unitId: 'dev-qa', managerRoleId: 'dev-lead', name: '自动化测试' },
      'lead'
    )
    expect(f.saveStructure).toHaveBeenCalledTimes(2)
    expect(f.tier('lead', 'dev-eng', 'eng')).toMatchObject({ agentId: 'eng', modelTier: 'strong' })
  })

  it('refuses a lead acting outside their jurisdiction', () => {
    const f = fixture()
    expect(() =>
      f.admin.execute('studio_appoint', { roleId: 'ops-eng', agentId: 'eng' }, 'lead')
    ).toThrow('studio_outside_jurisdiction')
    expect(() =>
      f.admin.execute(
        'studio_create_post',
        { unitId: 'ops', managerRoleId: 'ops-lead', name: '越权岗位' },
        'lead'
      )
    ).toThrow('studio_outside_jurisdiction')
    expect(() =>
      f.admin.execute(
        'studio_create_post',
        { unitId: 'dev', managerRoleId: 'chief', name: '挂到总管下' },
        'lead'
      )
    ).toThrow('studio_outside_jurisdiction')
    expect(() => f.admin.execute('studio_create_department', { name: '新部门' }, 'lead')).toThrow(
      'studio_outside_jurisdiction'
    )
    expect(() => f.tier('lead', 'ops-eng', 'opsEng')).toThrow('studio_outside_jurisdiction')
    expect(() =>
      f.admin.execute('studio_appoint', { roleId: 'qa', agentId: 'eng' }, 'eng')
    ).toThrow('studio_organization_admin_denied')
    expect(f.saveStructure).not.toHaveBeenCalled()
    expect(f.setAgentTier).not.toHaveBeenCalled()
  })

  it('refuses raising your own standing', () => {
    const f = fixture()
    expect(() =>
      f.admin.execute('studio_appoint', { roleId: 'dev-eng', agentId: 'lead' }, 'lead')
    ).toThrow('studio_self_elevation_denied')
    expect(() => f.tier('lead', 'dev-lead', 'lead')).toThrow('studio_self_elevation_denied')
    expect(() =>
      f.admin.execute(
        'studio_hand_over_post',
        { roleId: 'dev-eng', fromAgentId: 'eng', toAgentId: 'lead' },
        'lead'
      )
    ).toThrow('studio_self_elevation_denied')
    expect(f.setAgentTier).not.toHaveBeenCalled()
  })

  it('reserves the 总管 own appointment and tier for the user', () => {
    const f = fixture()
    expect(() => f.tier('ceo', 'chief', 'ceo')).toThrow('studio_reserved_for_user')
    expect(() =>
      f.admin.execute('studio_appoint', { roleId: 'ops-lead', agentId: 'ceo' }, 'ceo')
    ).toThrow('studio_reserved_for_user')
    // Everyone else stays within the 总管 jurisdiction.
    expect(f.tier('ceo', 'ops-eng', 'opsEng')).toMatchObject({ agentId: 'opsEng' })
  })
})
