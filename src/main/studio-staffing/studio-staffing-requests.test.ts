import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import {
  ManagedAgentProfileWriteSchema,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import { ModelTierTableWriteSchema } from '../../shared/studio-model-tiers'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { StudioTicketRequests } from '../studio-tickets/studio-ticket-requests'
import {
  departmentDirectory,
  member,
  organizationOf
} from '../studio-tickets/studio-ticket.fixture'
import { StudioStaffingRequests } from './studio-staffing-requests'
import type { StudioToolEntitlement } from '../studio-messaging/studio-permission-execution'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
})

const agent = (id: string, system: 'codex' | 'claude'): ManagedAgentInstance => ({
  id,
  system,
  displayName: id,
  workspaceId: 'folder',
  workspacePath: null,
  createdAt: '2026-10-28T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: null
})

function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'agent-studio-staffing-'))
  const kernel = new CollaborationKernelRepository(join(folder, 'kernel.sqlite'))
  cleanups.push(() => {
    kernel.close()
    rmSync(folder, { recursive: true, force: true })
  })
  let directory: ManagedAgentDirectorySnapshot = departmentDirectory('dev-room')
  directory = {
    ...directory,
    modelTiers: { codex: { strong: 'gpt-5', standard: 'gpt-5-mini' } },
    organizationUnits: [
      ...(directory.organizationUnits ?? []),
      {
        id: 'tank',
        name: '智囊团',
        kind: 'team',
        parentId: 'root',
        roomId: 'tank-room',
        function: 'think_tank'
      },
      {
        id: 'eff',
        name: '效能部',
        kind: 'department',
        parentId: 'root',
        leadRoleId: 'eff-lead',
        roomId: 'eff-room',
        function: 'efficiency'
      }
    ],
    roles: [
      ...directory.roles,
      { id: 'eff-lead', name: '效能经理', responsibilities: '', organizationUnitId: 'eff' }
    ],
    profiles: [
      ...directory.profiles.map((profile) =>
        profile.agentId === 'eng' ? { ...profile, modelTier: 'standard' as const } : profile
      ),
      {
        agentId: 'hr',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['eff-lead'], responsibilities: '' }]
      }
    ]
  }
  const post = vi.fn()
  const saveProfile = vi.fn((value: unknown) => {
    const write = ManagedAgentProfileWriteSchema.parse(value)
    directory = {
      ...directory,
      profiles: directory.profiles.map((profile) =>
        profile.agentId === write.agentId
          ? { ...profile, modelTier: write.modelTier ?? undefined }
          : profile
      )
    }
    return directory
  })
  const saveModelTiers = vi.fn((value: unknown) => {
    const write = ModelTierTableWriteSchema.parse(value)
    directory = { ...directory, modelTiers: write.table }
    return directory
  })
  const tankMembers = [{ ...member('tank-room', 'chair'), role: 'moderator' as const }]
  const requests = new StudioTicketRequests({
    store: kernel.tickets,
    tickets: { post },
    rooms: { listMembers: (roomId) => (roomId === 'tank-room' ? tankMembers : []) },
    organization: () => organizationOf(directory),
    hire: vi.fn()
  })
  const staffing = new StudioStaffingRequests({
    requests,
    store: kernel.tickets,
    tickets: { post },
    agents: () => [agent('lead', 'codex'), agent('eng', 'codex'), agent('hr', 'claude')],
    directory: () => directory,
    saveProfile,
    saveModelTiers
  })
  return { staffing, post, directory: () => directory }
}

const hr = { kind: 'agent', roomId: 'eff-room', agentId: 'hr' } as const
const chair = { kind: 'agent', roomId: 'tank-room', agentId: 'chair' } as const

describe('staffing changes through the think tank', () => {
  it('accepts current global role grants for staffing access while retaining the designated decision maker', () => {
    const f = fixture()
    const caller = { kind: 'agent' as const, roomId: 'dev-room', agentId: 'lead' }
    const entitlement: StudioToolEntitlement = {
      source: 'role',
      agentId: 'lead',
      permissionId: 'studio_staffing_overview',
      projectId: null,
      policyRevision: 8,
      isCurrent: () => true
    }
    expect(f.staffing.overview(caller, entitlement).agents.length).toBeGreaterThan(0)
    for (const invalid of [
      { ...entitlement, projectId: 'project' },
      { ...entitlement, isCurrent: () => false },
      { ...entitlement, agentId: 'someone-else' }
    ]) {
      expect(() => f.staffing.overview(caller, invalid)).toThrow('studio_staffing_not_efficiency')
    }
    const proposal = f.staffing.propose(
      caller,
      {
        title: 'Tier proposal',
        reason: 'Observed failures',
        changes: [{ kind: 'agent_tier', agentId: 'eng', tier: 'strong' }]
      },
      {
        ...entitlement,
        permissionId: 'studio_propose_staffing'
      }
    )
    expect(() => f.staffing.decide(caller, { ticketId: proposal.ticketId, approve: true })).toThrow(
      'studio_staffing_decision_denied'
    )
    expect(() => f.staffing.overview(caller)).toThrow('studio_staffing_not_efficiency')
  })
  it('shows the efficiency lead every Agent with its tier and model', () => {
    const overview = fixture().staffing.overview(hr)
    expect(overview.agents.find((entry) => entry.agentId === 'eng')).toMatchObject({
      system: 'codex',
      tier: 'standard',
      tierModel: 'gpt-5-mini',
      posts: ['开发部 · 工程师']
    })
    expect(() =>
      fixture().staffing.overview({ kind: 'agent', roomId: 'dev-room', agentId: 'lead' })
    ).toThrow('studio_staffing_not_efficiency')
  })

  it('applies an approved proposal and moves the affected Agents', () => {
    const f = fixture()
    const ticket = f.staffing.propose(hr, {
      title: '工程师升档',
      reason: '退回次数多',
      changes: [
        { kind: 'agent_tier', agentId: 'eng', tier: 'strong' },
        { kind: 'tier_model', system: 'codex', tier: 'strong', model: 'gpt-5.5' }
      ]
    })
    expect(f.post).toHaveBeenLastCalledWith(
      'tank-room',
      'chair',
      expect.objectContaining({ kind: 'staffing' }),
      'staffing',
      expect.stringContaining('eng 改用强档')
    )
    expect(() => f.staffing.decide(hr, { ticketId: ticket.ticketId, approve: true })).toThrow(
      'studio_staffing_decision_denied'
    )
    expect(f.staffing.decide(chair, { ticketId: ticket.ticketId, approve: true }).status).toBe(
      'accepted'
    )
    expect(f.directory().profiles.find((entry) => entry.agentId === 'eng')?.modelTier).toBe(
      'strong'
    )
    expect(f.directory().modelTiers?.codex).toEqual({ strong: 'gpt-5.5', standard: 'gpt-5-mini' })
    expect(f.post).toHaveBeenLastCalledWith(
      'eff-room',
      'hr',
      expect.anything(),
      'staffing-decided',
      expect.stringContaining('配置已保存')
    )
  })

  it('changes nothing when the think tank declines', () => {
    const f = fixture()
    const ticket = f.staffing.propose(hr, {
      title: '降档',
      reason: '省额度',
      changes: [{ kind: 'agent_tier', agentId: 'eng', tier: 'light' }]
    })
    const decided = f.staffing.decide(chair, {
      ticketId: ticket.ticketId,
      approve: false,
      note: '质量优先'
    })
    expect(decided.report).toBe('未批准：质量优先')
  })
})

it('writes an individual Agent tier through existing staffing for subsequent turns', () => {
  const f = fixture()
  f.staffing.setAgentTier('eng', 'strong')
  expect(f.directory().profiles.find((profile) => profile.agentId === 'eng')?.modelTier).toBe(
    'strong'
  )
  expect(
    f.directory().profiles.find((profile) => profile.agentId === 'lead')?.modelTier
  ).toBeUndefined()
})
