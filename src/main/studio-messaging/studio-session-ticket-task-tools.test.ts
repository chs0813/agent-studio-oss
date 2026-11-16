import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { TicketTaskHost } from '../workflow/workflow-review-ticket-dispatch'
import {
  executeSessionTicketTaskTool,
  type SessionTicketTaskDependencies
} from './studio-session-ticket-task-tools'

const ownerRef = `native-owner:v1:${'a'.repeat(64)}`
const participant = () => ({
  systemId: 'claude',
  sessionId: 'room-session',
  roomBinding: {
    agentId: 'lead',
    membershipEpoch: 2,
    capabilityEpoch: 3,
    claimId: 'claim-1',
    ownerRef
  }
})
const ticket = {
  ticketId: 'ticket-1',
  dispatch: { leadAgentId: 'lead', roomId: 'dept-room' },
  taskContractIds: ['contract-1']
}
const createInput = {
  ticketId: 'ticket-1',
  executorRoleId: 'role-exec',
  title: 'Draft',
  prompt: 'Write it',
  reviewCriteria: 'Complete and sourced',
  idempotencyKey: 'key-1'
}

function request(isCurrent = () => true): NativeSessionToolRequest {
  return {
    binding: { agent: 'claude', sessionId: 'lead-session', managedAgentId: 'lead' },
    turnId: 'turn-1',
    callId: 'call-1',
    tool: 'studio_create_review_task',
    arguments: {},
    isCurrent
  }
}

function deps(overrides: Partial<SessionTicketTaskDependencies> = {}) {
  const hosts: TicketTaskHost[] = []
  const value: SessionTicketTaskDependencies = {
    tasks: {
      createFromTicket: vi.fn(async (_input: unknown, host: TicketTaskHost) => {
        hosts.push(host)
        host.assertCurrent()
        return { intentId: 'intent-1' }
      }),
      reviewMemberTask: vi.fn(async (_input: unknown, host: TicketTaskHost) => {
        hosts.push(host)
        return { reviewed: true }
      })
    },
    tickets: () => [ticket],
    participant: () => participant(),
    homeRoomId: () => 'home-room',
    ...overrides
  }
  return { value, hosts }
}

describe('session ticket task tools', () => {
  it('ignores tools it does not own', async () => {
    const { value } = deps()
    await expect(
      executeSessionTicketTaskTool(value, 'lead', 'studio_list_tickets', {}, request())
    ).resolves.toBeNull()
  })

  it('creates a ticket task coordinated by the lead Room binding in the ticket Room', async () => {
    const participantSpy = vi.fn(() => participant())
    const { value, hosts } = deps({ participant: participantSpy })
    const result = await executeSessionTicketTaskTool(
      value,
      'lead',
      'studio_create_review_task',
      createInput,
      request()
    )
    expect(result?.success).toBe(true)
    expect(participantSpy).toHaveBeenCalledWith('dept-room', 'lead')
    expect(hosts[0].authorization).toMatchObject({
      roomId: 'dept-room',
      agentId: 'lead',
      provider: 'claude',
      sessionId: 'room-session',
      claimId: 'claim-1',
      ownerRef,
      membershipEpoch: 2,
      capabilityEpoch: 3
    })
  })

  it('refuses organization tasks without a ticket from a session', async () => {
    const { value } = deps()
    const { ticketId: _omit, ...withoutTicket } = createInput
    const result = await executeSessionTicketTaskTool(
      value,
      'lead',
      'studio_create_review_task',
      withoutTicket,
      request()
    )
    expect(result).toMatchObject({ success: false })
    expect(result?.text).toContain('studio_task_ticket_required')
    expect(value.tasks.createFromTicket).not.toHaveBeenCalled()
  })

  it('reports a missing Room binding instead of creating the task', async () => {
    const { value } = deps({
      participant: () => {
        throw new Error('workflow_review_room_binding_unavailable')
      }
    })
    await expect(
      executeSessionTicketTaskTool(
        value,
        'lead',
        'studio_create_review_task',
        createInput,
        request()
      )
    ).rejects.toThrow('studio_task_room_binding_missing')
  })

  it('stops when the Room binding changes or the session call is no longer current', async () => {
    let claimId = 'claim-1'
    const { value, hosts } = deps({
      participant: () => ({
        ...participant(),
        roomBinding: { ...participant().roomBinding, claimId }
      })
    })
    value.tasks.createFromTicket = vi.fn(async (_input: unknown, host: TicketTaskHost) => {
      hosts.push(host)
      return undefined
    })
    await executeSessionTicketTaskTool(
      value,
      'lead',
      'studio_create_review_task',
      createInput,
      request()
    )
    claimId = 'claim-2'
    expect(() => hosts[0].assertCurrent()).toThrow('studio_task_caller_changed')
    claimId = 'claim-1'
    let current = true
    await executeSessionTicketTaskTool(
      value,
      'lead',
      'studio_create_review_task',
      createInput,
      request(() => current)
    )
    current = false
    expect(() => hosts[1].assertCurrent()).toThrow('studio_task_caller_changed')
  })

  it('reviews a member task in the Room of the ticket that owns the contract', async () => {
    const participantSpy = vi.fn(() => participant())
    const { value, hosts } = deps({ participant: participantSpy })
    const result = await executeSessionTicketTaskTool(
      value,
      'lead',
      'studio_review_member_task',
      { contractId: 'contract-1', round: 0, verdict: 'accept', note: 'Looks right' },
      request()
    )
    expect(result?.success).toBe(true)
    expect(participantSpy).toHaveBeenCalledWith('dept-room', 'lead')
    expect(hosts[0].authorization.roomId).toBe('dept-room')
  })

  it('refuses a session whose provider differs from the Room binding', async () => {
    const { value } = deps({ participant: () => ({ ...participant(), systemId: 'codex' }) })
    await expect(
      executeSessionTicketTaskTool(
        value,
        'lead',
        'studio_create_review_task',
        createInput,
        request()
      )
    ).rejects.toThrow('studio_task_caller_changed')
  })
})
