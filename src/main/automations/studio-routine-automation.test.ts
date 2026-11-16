import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { hour, monday8, studioAutomationFixture } from './studio-automation-actions.fixture'

describe('department routines through the original automation owner', () => {
  it('uses the original registered run context for projectRef and never treats a legacy repo id as a business project', async () => {
    const f = studioAutomationFixture()
    f.state.automations[0] = {
      ...f.state.automations[0]!,
      projectId: 'legacy-repo',
      runContext: {
        kind: 'workspace-run',
        projectId: 'registered-project',
        repoId: 'source-repo',
        projectHostSetupId: 'setup',
        hostId: 'local',
        path: '/isolated-source'
      }
    }
    const [ticket] = await f.tick(monday8 + 2 * hour)
    expect(ticket?.projectId).toBe('registered-project')
    expect(ticket?.projectRef).toMatchObject({
      projectId: 'registered-project',
      repoId: 'source-repo',
      workspaceMode: 'reuse'
    })
    expect(ticket?.execution).toEqual({ mode: 'direct' })
  })
  it('opens one original routine ticket and waits for acceptance', async () => {
    const f = studioAutomationFixture()
    expect(await f.tick(monday8)).toEqual([])
    const [ticket] = await f.tick(monday8 + 2 * hour)
    expect(ticket).toMatchObject({
      kind: 'routine',
      department: '商业开发部',
      requester: { kind: 'operator' },
      routine: { routineId: 'scout', review: 'auto', scheduledFor: monday8 + hour }
    })
    f.tickets[0] = { ...f.tickets[0]!, status: 'delivered' }
    expect(await f.tick(monday8 + 7 * 24 * hour + 2 * hour)).toEqual([])
    f.tickets[0] = { ...f.tickets[0]!, status: 'accepted' }
    expect((await f.tick(monday8 + 7 * 24 * hour + 2 * hour))[0]?.routine?.scheduledFor).toBe(
      monday8 + hour + 7 * 24 * hour
    )
  })

  it.each(['delivered', 'escalated'] as const)(
    'retains the unaccepted gate for a %s ticket',
    async (status) => {
      const f = studioAutomationFixture()
      await f.tick(monday8 + 2 * hour)
      f.tickets[0] = { ...f.tickets[0]!, status }
      expect(await f.tick(monday8 + 7 * 24 * hour + 2 * hour)).toEqual([])
      expect(f.state.automationRuns).toHaveLength(1)
    }
  )

  it.each(['waiting', 'open'] as const)(
    'closes a %s routine run that stayed undelivered for a day so the next one opens',
    async (status) => {
      const f = studioAutomationFixture()
      await f.tick(monday8 + 2 * hour)
      f.tickets[0] = { ...f.tickets[0]!, status, updatedAt: new Date(monday8).toISOString() }
      const [next] = await f.tick(monday8 + 7 * 24 * hour + 2 * hour)
      expect(f.tickets[0]).toMatchObject({ status: 'accepted' })
      expect(next?.routine?.scheduledFor).toBe(monday8 + hour + 7 * 24 * hour)
    }
  )

  it('opens a routine that is less than two hours late and preserves the legacy id', async () => {
    const f = studioAutomationFixture()
    const due = monday8 + hour + 21 * 24 * hour
    const [ticket] = await f.tick(due + 90 * 60_000)
    expect(ticket?.routine?.scheduledFor).toBe(due)
    expect(ticket?.ticketId).toBe(
      `ticket-${createHash('sha256').update(`routine:bd:scout:${due}`).digest('hex').slice(0, 32)}`
    )
    expect(f.open).toHaveBeenCalledOnce()
  })

  it('skips a routine missed while Studio was closed and opens the next occurrence on time', async () => {
    const f = studioAutomationFixture()
    expect(await f.tick(monday8 + 5 * hour)).toEqual([])
    expect(f.state.automationRuns[0]).toMatchObject({
      status: 'skipped_missed',
      scheduledFor: monday8 + hour
    })
    expect(f.open).not.toHaveBeenCalled()
    const [next] = await f.tick(monday8 + hour + 7 * 24 * hour)
    expect(next?.routine?.scheduledFor).toBe(monday8 + hour + 7 * 24 * hour)
  })

  it('continues from legacy accepted ticket anchors without repeating the old occurrence', async () => {
    const f = studioAutomationFixture()
    await f.tick(monday8 + 2 * hour)
    f.state.automationRuns = []
    f.tickets[0] = { ...f.tickets[0]!, status: 'accepted' }
    f.state.automations[0] = { ...f.state.automations[0]!, nextRunAt: monday8 }
    expect(await f.tick(monday8 + 2 * hour)).toEqual([])
    expect(f.open).toHaveBeenCalledOnce()
  })
})

it('assigns the daily three-line report to the department superior through the ticket owner', async () => {
  const f = studioAutomationFixture()
  f.requesterForRoutine.mockReturnValue({ kind: 'agent', roomId: 'chief-room', agentId: 'chief' })
  const [ticket] = await f.tick(monday8 + 2 * hour)
  expect(f.requesterForRoutine).toHaveBeenCalledWith('bd')
  expect(ticket?.requester).toEqual({ kind: 'agent', roomId: 'chief-room', agentId: 'chief' })
})

it('retains the same automation run until its superior can receive the routine report', async () => {
  const f = studioAutomationFixture()
  f.requesterForRoutine.mockImplementationOnce(() => {
    throw new Error('studio_routine_supervisor_unavailable')
  })
  expect(await f.tick(monday8 + 2 * hour)).toEqual([])
  const runId = f.state.automationRuns[0]!.id
  f.requesterForRoutine.mockReturnValue({ kind: 'agent', roomId: 'chief-room', agentId: 'chief' })
  await f.actions.reconcile(f.runs)
  expect(f.state.automationRuns).toHaveLength(1)
  expect(f.state.automationRuns[0]).toMatchObject({ id: runId, status: 'completed' })
  expect(f.tickets).toHaveLength(1)
})
