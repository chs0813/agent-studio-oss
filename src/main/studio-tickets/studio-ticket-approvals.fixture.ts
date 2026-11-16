import { vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { StudioApprovalPolicyOwner } from '../studio-messaging/studio-approval-policy-owner'
import { StudioStaffingRequests } from '../studio-staffing/studio-staffing-requests'
import { ManagedAgentProfileWriteSchema } from '../../shared/managed-agent-directory-types'
import { ModelTierTableWriteSchema } from '../../shared/studio-model-tiers'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { StudioTicketRequests } from './studio-ticket-requests'
import { StudioTicketService } from './studio-ticket-service'
import { StudioTicketApprovals } from './studio-ticket-approvals'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'

export function ticketApprovalsFixture(mode?: 'auto' | 'operator' | 'superior' | 'forbidden') {
  const kernel = new CollaborationKernelRepository(':memory:')
  const repository = new RoomV2Repository(':memory:')
  let directory = departmentDirectory('dev-room')
  directory.organizationUnits = [
    ...(directory.organizationUnits ?? []).map((unit) =>
      unit.id === 'dev' ? { ...unit, projectId: 'web' } : unit
    ),
    {
      id: 'tank',
      name: 'Think tank',
      kind: 'team',
      parentId: 'root',
      roomId: 'tank-room',
      function: 'think_tank'
    },
    {
      id: 'eff',
      name: 'Efficiency',
      kind: 'department',
      parentId: 'root',
      roomId: 'eff-room',
      leadRoleId: 'hr',
      function: 'efficiency'
    }
  ]
  directory.roles.push(
    { id: 'chair', name: 'Chair', responsibilities: '' },
    { id: 'hr', name: 'HR', responsibilities: '' }
  )
  directory.profiles.push(
    ...['chair', 'hr'].map((id) => ({
      agentId: id,
      revision: 1,
      assignments: [{ projectId: null, roleIds: [id], responsibilities: '' }]
    }))
  )
  if (mode) {
    directory.approvalPolicy = { schemaVersion: 1, global: { hiring: { mode } }, byRole: {} }
  }
  for (const id of ['dev-room', 'tank-room', 'eff-room']) {
    repository.createRoom(room(id))
  }
  for (const entry of [
    member('dev-room', 'lead'),
    member('tank-room', 'chair'),
    member('eff-room', 'hr')
  ]) {
    repository.putMember(entry.agentId === 'chair' ? { ...entry, role: 'moderator' } : entry)
  }
  const organization = () => ({
    ...organizationOf(directory),
    approvalPolicy: directory.approvalPolicy
  })
  const deliver = vi.fn<(event: RoomV2Event, agentId: string) => Promise<void>>(async () => {})
  const forward = vi.fn(async () => {})
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms: repository,
    organization,
    deliver
  })
  const hire = vi.fn(async () => ({ agentId: 'new', displayName: 'New staff' }))
  const requests = new StudioTicketRequests({
    store: kernel.tickets,
    tickets,
    rooms: repository,
    organization,
    hire
  })
  tickets.requests = requests
  const saveProfile = vi.fn((input: unknown) => {
    const write = ManagedAgentProfileWriteSchema.parse(input)
    directory.profiles = directory.profiles.map((profile) =>
      profile.agentId === write.agentId
        ? { ...profile, modelTier: write.modelTier ?? undefined }
        : profile
    )
    return directory
  })
  const saveModelTiers = vi.fn((input: unknown) => {
    directory.modelTiers = ModelTierTableWriteSchema.parse(input).table
    return directory
  })
  const staffing = new StudioStaffingRequests({
    requests,
    store: kernel.tickets,
    tickets,
    agents: () =>
      organization().agents.map((entry): ManagedAgentInstance => ({
        id: entry.agentId,
        system: 'codex',
        displayName: entry.displayName,
        workspaceId: 'folder',
        workspacePath: null,
        createdAt: '2026-10-28T00:00:00.000Z',
        lastOpenedAt: null,
        tabId: null
      })),
    directory: () => directory,
    saveProfile,
    saveModelTiers
  })
  tickets.staffing = staffing
  const approvals = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    deliver,
    policy: new StudioApprovalPolicyOwner({ repository, organization, forwardToPrivate: forward })
  })
  const bind = () =>
    new StudioTicketApprovals({
      repository,
      store: kernel.tickets,
      approvals,
      tickets,
      requests,
      staffing: () => staffing
    })
  const owner = bind()
  return {
    kernel,
    repository,
    directory,
    tickets,
    requests,
    staffing,
    approvals,
    owner,
    bind,
    hire,
    deliver,
    forward,
    saveProfile,
    saveModelTiers,
    close: () => {
      owner.close()
      repository.close()
      kernel.close()
    }
  }
}

export const hiringLead = { kind: 'agent', roomId: 'dev-room', agentId: 'lead' } as const
export const hiringReviewer = { kind: 'agent', roomId: 'tank-room', agentId: 'chair' } as const
export const hiringRequest = {
  postName: 'Analyst',
  responsibilities: 'Recurring analysis for the department',
  system: 'codex',
  modelTier: 'standard',
  permissions: ['department'],
  expectedUsage: 'About two tickets a week',
  newSpend: false,
  reason: 'Recurring work'
} as const
