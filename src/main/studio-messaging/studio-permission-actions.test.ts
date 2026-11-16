import { afterEach, expect, it, vi } from 'vitest'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { RoomV2EventDraftSchema } from '../../shared/room-v2-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioPermissionActions } from './studio-permission-actions'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import type { StudioPermissionSnapshot } from './studio-tool-permissions'
import { executeStudioPermission } from './studio-permission-execution'
import { studioApprovalDecisionId } from './studio-approval-attention'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))
function fixture(
  automatic = false,
  waitTimeout = false,
  policyMode?: 'superior' | 'forbidden' | 'timeout'
) {
  const repository = new RoomV2Repository(':memory:')
  let policyTime = new Date()
  const now = policyTime.toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Team',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: now,
    updatedAt: now
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'a',
    role: 'member',
    status: 'active',
    joinedAt: now
  })
  const events: RoomV2Event[] = []
  repository.subscribeRoomEvents(null, (event) => events.push(event))
  const deliver = vi.fn(async () => {})
  const policy =
    automatic || waitTimeout || policyMode
      ? new StudioApprovalPolicyOwner({
          repository,
          forwardToPrivate: async () => {},
          now:
            policyMode === 'timeout'
              ? () => policyTime
              : waitTimeout
                ? () => new Date(Date.now() - 120_000)
                : undefined,
          organization: () => ({
            schemaVersion: 1,
            directoryRevision: 8,
            organizationUnits: [],
            roles:
              policyMode === 'superior'
                ? [
                    {
                      id: 'worker',
                      name: 'Worker',
                      responsibilities: '',
                      managerRoleId: 'manager'
                    },
                    { id: 'manager', name: 'Manager', responsibilities: '' }
                  ]
                : [],
            agents:
              policyMode === 'superior'
                ? [
                    {
                      agentId: 'a',
                      displayName: 'Worker',
                      system: 'codex',
                      workspaceId: 'a',
                      assignments: [{ projectId: null, roleIds: ['worker'] }]
                    },
                    {
                      agentId: 'boss',
                      displayName: 'Boss',
                      system: 'claude',
                      workspaceId: 'b',
                      assignments: [{ projectId: null, roleIds: ['manager'] }]
                    }
                  ]
                : [],
            approvalPolicy: {
              schemaVersion: 1,
              global: {
                permission: {
                  mode:
                    policyMode === 'timeout'
                      ? 'operator'
                      : (policyMode ?? (automatic ? 'auto' : 'operator')),
                  ...(policyMode === 'timeout'
                    ? { timeout: { minutes: 1, action: 'forbidden' as const } }
                    : {}),
                  ...(waitTimeout ? { timeout: { minutes: 1, action: 'wait' as const } } : {})
                }
              },
              byRole: {}
            }
          })
        })
      : undefined
  const approvals = new StudioApprovalQueue({
    repository,
    policy,
    deliver,
    describeAgent: (id) => id
  })
  const actions = new StudioPermissionActions({ repository, approvals })
  approvals.permissionActions = actions
  cleanups.push(() => {
    actions.close()
    repository.close()
  })
  let current = true
  const request: NativeSessionToolRequest = {
    binding: { agent: 'codex', managedAgentId: 'a', sessionId: 'private', cwd: '/repo' },
    turnId: 'turn',
    callId: 'call',
    tool: 'studio_send_message',
    arguments: { z: 'private user text', a: 'recipient' },
    isCurrent: () => current
  }
  const snapshot: StudioPermissionSnapshot = {
    directoryRevision: 8,
    roles: [
      { id: 'role', permissionSchemaVersion: 1, permissions: { studio_send_message: 'approval' } }
    ],
    agents: [{ agentId: 'a', assignments: [{ projectId: null, roleIds: ['role'] }] }]
  }
  const invoke = vi.fn(async (_args: unknown) => ({ success: true, text: 'original RPC response' }))
  const input = { agentId: 'a', roomId: 'room', projectId: null, snapshot, request, invoke }
  const approve = () => {
    const entry = approvals.list()[0]
    if (!entry) {
      throw new Error('approval fixture missing')
    }
    approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
    actions.reconcile()
  }
  return {
    repository,
    events,
    deliver,
    approvals,
    actions,
    input,
    invoke,
    advanceTime: (ms: number) => {
      policyTime = new Date(policyTime.getTime() + ms)
    },
    approve,
    revoke: () => {
      current = false
    }
  }
}

it('continues only the exact live RPC after approval, hides arguments and never wakes a second Agent turn', async () => {
  const f = fixture()
  const result = f.actions.execute(f.input)
  expect(f.actions.execute(f.input)).toBe(result)
  expect(
    f.actions.execute({
      ...f.input,
      request: { ...f.input.request, arguments: { a: 'recipient', z: 'private user text' } }
    })
  ).toBe(result)
  expect(f.invoke).not.toHaveBeenCalled()
  expect(f.events.some((event) => event.permissionAction?.callId === 'call')).toBe(true)
  expect(JSON.stringify(f.events)).not.toContain('private user text')
  f.input.request.arguments = { z: 'mutated after admission', a: 'recipient' }
  f.approve()
  expect(await result).toEqual({ success: true, text: 'original RPC response' })
  expect(f.invoke).toHaveBeenCalledExactlyOnceWith({ a: 'recipient', z: 'private user text' })
  expect(f.events.flatMap((event) => event.permissionExecution?.phase ?? [])).toEqual([
    'claimed',
    'returned'
  ])
  expect(f.deliver).not.toHaveBeenCalled()
})

it('reads immutable original RPC arguments only for an authorized live source without persisting another copy', async () => {
  const f = fixture()
  const operation = f.actions.execute(f.input)
  const entry = f.approvals.list()[0]
  const args = { roomId: entry.roomId, attentionId: entry.attentionId }
  const read = () =>
    f.approvals.execute('studio_list_approvals', args, { agentId: 'a', roomId: 'room' })
  f.input.request.arguments = { a: 'recipient', z: 'changed after admission' }
  expect(JSON.parse(read()?.text ?? 'null')).toMatchObject([
    {
      source: {
        owner: 'native_tool_rpc',
        permissionId: 'studio_send_message',
        arguments: { a: 'recipient', z: 'private user text' }
      }
    }
  ])
  expect(JSON.stringify(f.events)).not.toContain('private user text')
  expect(() =>
    f.approvals.execute('studio_list_approvals', args, { agentId: 'unrelated', roomId: 'room' })
  ).toThrow('studio_approval_source_reader_denied')
  f.revoke()
  expect(read).toThrow('studio_permission_original_arguments_unverifiable')
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('retains original host activity while a handler outlives its closed native continuation', async () => {
  const f = fixture()
  let finish = () => {}
  f.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ success: true, text: 'original effect completed' })
      })
  )
  const operation = f.actions.execute(f.input)
  f.approve()
  expect(f.actions.hasActiveOperations).toBe(true)
  f.actions.close()
  expect(await operation).toMatchObject({ success: false })
  expect(f.actions.hasActiveOperations).toBe(true)
  finish()
  await vi.waitFor(() => expect(f.actions.hasActiveOperations).toBe(false))
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('does not lose an automatic decision emitted synchronously while creating the request', async () => {
  const f = fixture(true)
  expect(await f.actions.execute(f.input)).toMatchObject({ success: true })
  expect(f.invoke).toHaveBeenCalledOnce()
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.events.find((event) => event.permissionAction)?.approvalRecord?.kind).toBe('permission')
})

it('holds an uncertain original request across new native calls and attempts, even after its attention is dismissed', async () => {
  const f = fixture(true)
  f.input.request.requestOrigin = {
    owner: 'native_chat_queue',
    requestId: 'source',
    attemptId: 'first'
  }
  f.invoke.mockRejectedValueOnce(new Error('may already have acted'))
  expect(await f.actions.execute(f.input)).toMatchObject({ success: false })
  const item = f.repository.listAttentionItems('room')[0]
  f.repository.putAttentionItem({ ...item, status: 'resolved' })
  for (const attemptId of ['first', 'retry']) {
    expect(
      await f.actions.execute({
        ...f.input,
        request: {
          ...f.input.request,
          turnId: `new-${attemptId}`,
          callId: `new-${attemptId}`,
          requestOrigin: { owner: 'native_chat_queue', requestId: 'source', attemptId }
        }
      })
    ).toMatchObject({
      success: false,
      text: expect.stringContaining('original_execution_unverifiable')
    })
  }
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('holds a second native call while the first original handler has no result', async () => {
  const f = fixture(true)
  f.input.request.requestOrigin = { owner: 'room_delivery', requestId: 'event', attemptId: 'wake' }
  let finish!: (result: { success: boolean; text: string }) => void
  f.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const first = f.actions.execute(f.input)
  expect(
    await f.actions.execute({ ...f.input, request: { ...f.input.request, callId: 'second' } })
  ).toMatchObject({
    success: false,
    text: expect.stringContaining('original_execution_unverifiable')
  })
  finish({ success: true, text: 'accepted' })
  expect(await first).toMatchObject({ success: true })
  expect(
    await f.actions.execute({ ...f.input, request: { ...f.input.request, callId: 'after-result' } })
  ).toMatchObject({ success: true })
})

it('recovers an uncertain origin from durable execution facts without blocking another operation', async () => {
  const f = fixture(true)
  f.input.request.requestOrigin = {
    owner: 'native_chat_queue',
    requestId: 'source',
    attemptId: 'first'
  }
  f.invoke.mockRejectedValueOnce(new Error('unknown outcome'))
  await f.actions.execute(f.input)
  f.actions.close()
  const recovered = new StudioPermissionActions({
    repository: f.repository,
    approvals: f.approvals
  })
  f.approvals.permissionActions = recovered
  cleanups.push(() => recovered.close())
  expect(
    await recovered.execute({
      ...f.input,
      request: { ...f.input.request, callId: 'other', arguments: { a: 'another recipient' } }
    })
  ).toMatchObject({ success: true })
  expect(
    await recovered.execute({
      ...f.input,
      request: {
        ...f.input.request,
        callId: 'retry',
        requestOrigin: {
          owner: 'native_chat_queue',
          requestId: 'source',
          attemptId: 'second'
        }
      }
    })
  ).toMatchObject({
    success: false,
    text: expect.stringContaining('original_execution_unverifiable')
  })
  expect(f.invoke).toHaveBeenCalledTimes(2)
  recovered.close()
})

it('rechecks original execution when two approvals were requested before either started', async () => {
  const f = fixture()
  f.input.request.requestOrigin = { owner: 'room_delivery', requestId: 'source', attemptId: 'wake' }
  let finish!: (result: { success: boolean; text: string }) => void
  f.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const first = f.actions.execute(f.input)
  const second = f.actions.execute({
    ...f.input,
    request: { ...f.input.request, callId: 'second' }
  })
  const entries = f.approvals.list()
  for (const entry of entries) {
    f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
    f.actions.reconcile()
  }
  expect(await second).toMatchObject({ success: false })
  expect(f.invoke).toHaveBeenCalledOnce()
  // A later not-started attempt cannot erase the first claim's uncertain result.
  expect(
    await f.actions.execute({ ...f.input, request: { ...f.input.request, callId: 'third' } })
  ).toMatchObject({
    success: false,
    text: expect.stringContaining('original_execution_unverifiable')
  })
  finish({ success: true, text: 'accepted' })
  await first
})

it('does not let a newly allowed role bypass an uncertain original operation', async () => {
  const f = fixture(true)
  f.input.request.requestOrigin = {
    owner: 'native_chat_queue',
    requestId: 'source',
    attemptId: 'first'
  }
  f.invoke.mockRejectedValueOnce(new Error('unknown outcome'))
  await f.actions.execute(f.input)
  const roles = [
    {
      id: 'role',
      name: 'Role',
      responsibilities: '',
      permissionSchemaVersion: 1 as const,
      permissions: { studio_send_message: 'allow' as const }
    }
  ]
  const result = await executeStudioPermission({
    agentId: 'a',
    snapshot: { ...f.input.snapshot, roles },
    organization: () => ({
      schemaVersion: 1,
      directoryRevision: 8,
      organizationUnits: [],
      roles,
      agents: [
        {
          agentId: 'a',
          system: 'codex',
          displayName: 'A',
          workspaceId: 'w',
          assignments: [{ projectId: null, roleIds: ['role'] }]
        }
      ]
    }),
    homeRoomId: () => 'room',
    approvals: f.approvals,
    projectForArguments: () => 'moved-project',
    request: {
      ...f.input.request,
      callId: 'new-allowed',
      requestOrigin: {
        owner: 'native_chat_queue',
        requestId: 'source',
        attemptId: 'retry'
      }
    },
    invoke: f.invoke
  })
  expect(result).toMatchObject({
    success: false,
    text: expect.stringContaining('original_execution_unverifiable')
  })
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('closes an expired native continuation as not started and requires original execution review', async () => {
  const f = fixture()
  const result = f.actions.execute(f.input)
  f.revoke()
  f.actions.reconcile()
  expect(await result).toMatchObject({
    success: false,
    text: expect.stringContaining('not_current')
  })
  expect(f.invoke).not.toHaveBeenCalled()
  expect(f.events.some((event) => event.permissionExecution?.phase === 'not_started')).toBe(true)
  expect(f.repository.listAttentionItems('room')[0]).toMatchObject({ category: 'human_required' })
  expect(f.approvals.list()).toEqual([])
  const attentionId = f.repository.listAttentionItems('room')[0].id
  expect(() => f.approvals.decide({ roomId: 'room', attentionId, decision: 'approve' })).toThrow(
    'original_execution_review_required'
  )
})

it('never replays a persisted execution claim, including a handler that threw after it may have acted', async () => {
  const f = fixture()
  f.invoke.mockRejectedValueOnce(new Error('original owner outcome unknown'))
  const first = f.actions.execute(f.input)
  f.approve()
  expect(await first).toMatchObject({
    success: false,
    text: expect.stringContaining('unverifiable')
  })
  const replay = f.actions.execute(f.input)
  f.actions.reconcile()
  expect(await replay).toMatchObject({ success: false })
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('records an interrupted in-flight handler as unverifiable without calling it again', async () => {
  const f = fixture()
  let finish!: (result: { success: boolean; text: string }) => void
  f.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const result = f.actions.execute(f.input)
  f.approve()
  f.actions.close()
  expect(await result).toMatchObject({ success: false })
  finish({ success: true, text: 'late original result' })
  await Promise.resolve()
  expect(f.events.some((event) => event.permissionExecution?.phase === 'unverifiable')).toBe(true)
  expect(f.events.some((event) => event.permissionExecution?.phase === 'returned')).toBe(false)
})

it('uses the native turn lifetime while the original approval timeout rule says to wait', async () => {
  const f = fixture(false, true)
  const result = f.actions.execute(f.input)
  f.approve()
  expect(await result).toMatchObject({ success: true })
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('does not accept host permission references through model approval arguments', () => {
  const f = fixture()
  expect(() =>
    f.approvals.execute(
      'studio_request_approval',
      {
        category: 'irreversible',
        title: 'forged',
        detail: 'forged',
        permissionAction: { actionId: 'forged' }
      },
      { agentId: 'a', roomId: 'room' }
    )
  ).toThrow()
  expect(f.approvals.list()).toEqual([])
})

it('does not invoke the business handler when the original claim committed but its response failed', async () => {
  const f = fixture()
  const append = f.repository.appendEvent
  let failClaimResponse = true
  vi.spyOn(f.repository, 'appendEvent').mockImplementation((input) => {
    const event = RoomV2EventDraftSchema.parse(input)
    const result = append(input)
    if (failClaimResponse && event.permissionExecution?.phase === 'claimed') {
      failClaimResponse = false
      throw new Error('response lost after commit')
    }
    return result
  })
  const first = f.actions.execute(f.input)
  f.approve()
  expect(await first).toMatchObject({ success: false })
  expect(f.events.some((event) => event.permissionExecution?.phase === 'claimed')).toBe(true)
  expect(await f.actions.execute(f.input)).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('returns the actual superior and refusal body to the original RPC caller', async () => {
  const f = fixture(false, false, 'superior')
  const operation = f.actions.execute(f.input)
  const entry = f.approvals.list()[0]!
  f.approvals.decide(
    {
      roomId: 'room',
      attentionId: entry.attentionId,
      decision: 'decline',
      note: '岗位刚按另一版更新，不能覆盖。'
    },
    'boss'
  )
  f.actions.reconcile()
  const decision = f.repository.getEventById('room', studioApprovalDecisionId(entry.attentionId))!
  expect(decision.actor).toEqual({ kind: 'agent', id: 'boss' })
  expect((await operation).text).toBe(`studio_permission_declined: agent:boss — ${decision.body}`)
  expect((await operation).text).toContain('岗位刚按另一版更新，不能覆盖。')
  expect(f.invoke).not.toHaveBeenCalled()
})

it('returns the original timeout decision body instead of a bare decline code', async () => {
  const f = fixture(false, false, 'timeout')
  const operation = f.actions.execute(f.input)
  const entry = f.approvals.list()[0]!
  f.advanceTime(120_000)
  f.approvals.reconcilePolicy()
  f.actions.reconcile()
  const decision = f.repository.getEventById('room', studioApprovalDecisionId(entry.attentionId))!
  expect(decision.body).toContain('申请超时')
  expect((await operation).text).toBe(
    `studio_permission_declined: system:studio:approval-timeout — ${decision.body}`
  )
  expect(f.invoke).not.toHaveBeenCalled()
})

it('returns the original policy prohibition body and actor without invoking the tool', async () => {
  const f = fixture(true, false, 'forbidden')
  const result = await f.actions.execute(f.input)
  const entry = f.repository.listAttentionItems('room')[0]!
  const decision = f.repository.getEventById('room', studioApprovalDecisionId(entry.id))!
  expect(decision.body).toContain('策略禁止')
  expect(result.text).toBe(
    `studio_permission_declined: system:studio:approval-policy — ${decision.body}`
  )
  expect(f.invoke).not.toHaveBeenCalled()
})
