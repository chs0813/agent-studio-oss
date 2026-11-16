import { afterEach, describe, expect, it } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { RoomV2Repository } from './room-v2-repository'
import { member, room } from '../studio-tickets/studio-ticket.fixture'
import { chooseCrossSystemReviewer } from './organization-task-reviewer'
import { reportMissingReviewer } from './organization-task-reviewer-wait'

type System = StudioOrganizationSnapshot['agents'][number]['system']
function org(systems: Record<string, System>, extra: Partial<StudioOrganizationSnapshot> = {}) {
  const ids = Object.keys(systems)
  return {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [],
    roles: ids.map((id) => ({ id: `post-${id}`, name: id, responsibilities: '' })),
    agents: ids.map((agentId) => ({
      agentId,
      displayName: agentId,
      system: systems[agentId],
      workspaceId: 'w',
      assignments: [{ projectId: null, roleIds: [`post-${agentId}`] }]
    })),
    ...extra
  } satisfies StudioOrganizationSnapshot
}

describe('cross-system reviewer selection', () => {
  const snapshot = org({ exec: 'codex', sameSys: 'codex', other: 'claude', hermes: 'hermes' })
  const choose = (allowed: string[], requested?: string) =>
    chooseCrossSystemReviewer({
      snapshot,
      projectId: null,
      executorAgentId: 'exec',
      allowedRoleIds: allowed,
      ...(requested ? { requestedRoleId: requested } : {})
    })

  it('skips a reviewer on the executor system and picks the first on another system', () => {
    expect(choose(['post-sameSys', 'post-other', 'post-hermes'])).toEqual({
      ok: true,
      roleId: 'post-other',
      agentId: 'other',
      system: 'claude'
    })
  })

  it('refuses a requested reviewer on the same system instead of swapping it', () => {
    expect(choose(['post-sameSys', 'post-other'], 'post-sameSys')).toMatchObject({
      ok: false,
      reason: 'reviewer_same_system',
      executorSystem: 'codex'
    })
  })

  it('reports why every allowed post was excluded when none qualifies', () => {
    expect(choose(['post-sameSys', 'post-exec', 'post-missing'])).toMatchObject({
      ok: false,
      reason: 'no_cross_system_reviewer',
      considered: [
        { roleId: 'post-sameSys', why: 'same_system_as_executor' },
        { roleId: 'post-exec', why: 'same_system_as_executor' },
        { roleId: 'post-missing', why: 'role_not_found' }
      ]
    })
  })

  it('never picks a disabled Agent', () => {
    const disabled = {
      ...snapshot,
      agents: snapshot.agents.map((agent) =>
        agent.agentId === 'other' ? { ...agent, disabled: true } : agent
      )
    }
    expect(
      chooseCrossSystemReviewer({
        snapshot: disabled,
        projectId: null,
        executorAgentId: 'exec',
        allowedRoleIds: ['post-other', 'post-hermes']
      })
    ).toMatchObject({ ok: true, agentId: 'hermes' })
  })
})

describe('no qualifying reviewer', () => {
  let repository: RoomV2Repository | null = null
  afterEach(() => repository?.close())

  it('waits explicitly, keeps the rule and tells the 总管 once in their group Room', () => {
    repository = new RoomV2Repository(':memory:')
    repository.createRoom(room('chief-room'))
    repository.putMember(member('chief-room', 'ceo'))
    const snapshot = org(
      { ceo: 'claude', exec: 'codex', sameSys: 'codex' },
      {
        organizationUnits: [
          {
            id: 'root',
            name: '公司',
            kind: 'group',
            parentId: null,
            leadRoleId: 'post-ceo',
            roomId: 'chief-room'
          }
        ]
      }
    )
    const choice = chooseCrossSystemReviewer({
      snapshot,
      projectId: null,
      executorAgentId: 'exec',
      allowedRoleIds: ['post-sameSys']
    })
    if (choice.ok) {
      throw new Error('expected no reviewer')
    }
    const report = () =>
      reportMissingReviewer({
        rooms: repository!,
        organization: () => snapshot,
        projectId: null,
        coordinatorRoomId: 'dev-room',
        key: 'task-key',
        title: '修复',
        choice
      })
    const result = JSON.parse(report().text)
    report()
    expect(result).toMatchObject({ status: 'waiting_for_reviewer', chiefNotified: true })
    const notices = repository
      .listEvents('chief-room', { limit: 20 })
      .events.filter((event) => event.actor.kind === 'system')
    expect(notices).toHaveLength(1)
    expect(notices[0].subjectAgentId).toBe('ceo')
    expect(notices[0].body).toContain('与执行方同一系统')
    expect(notices[0].body).toContain('规则不放宽')
  })
})
