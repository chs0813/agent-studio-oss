import { describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { completeReviewFixture } from './n8n-review-output.fixture'
import { organizationReportFixture } from './organization-report-feedback.fixture'

describe('proactive report and supervisor fallback use the same execution', () => {
  it('keeps a missing-report reminder pending until its delay, then updates the same task when a report arrives', async () => {
    const f = await organizationReportFixture([
      {
        id: 'missing',
        event: 'execution_report_missing',
        targetRoleIds: [],
        includeSupervisor: true,
        afterSeconds: 60
      },
      { id: 'report', event: 'execution_reported', targetRoleIds: [], includeSupervisor: true }
    ])
    const launch = f.kernel.getN8nReviewLaunch(f.runId)!
    const target = launch.targets[0]!
    f.findManagedRequest.mockImplementation((agentId, key) =>
      agentId === target.binding.managedAgentId
        ? {
            hostKey: 'local',
            binding: target.binding,
            id: 'original-queue-executor',
            idempotencyKey: key,
            text: 'task',
            status: 'completed',
            turnId: 'original-turn-executor',
            createdAt: f.now,
            updatedAt: f.now
          }
        : null
    )
    expect(f.tasks.hasPendingFeedback()).toBe(true)
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(0)
    f.advance(61)
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(1)
    expect(f.notices()[0].body).toContain('Report pending; no successful outcome is inferred')
    expect(f.tasks.hasPendingFeedback()).toBe(false)
    const draft = {
      title: 'Result',
      body: 'Work',
      artifactPath: 'report.json',
      report: {
        summary: 'Report recovered',
        verification: 'Checked the existing output',
        openIssues: []
      }
    }
    writeFileSync(
      join(f.agents.find((agent) => agent.id === 'executor')!.workspacePath!, 'report.json'),
      JSON.stringify(draft)
    )
    await completeReviewFixture(
      f,
      f.runId,
      'executor',
      launch.definition.nodes[0]!.task!.prompt.replace(
        '{{roundInput}}',
        JSON.stringify(launch.roundInput)
      ),
      draft,
      []
    )
    await f.tasks.reconcileFeedback()
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(2)
    expect(f.notices()[1].body).toContain(f.task.contractId)
    expect(f.notices()[1].body).toContain('Report recovered')
    expect(f.kernel.listN8nReviewLaunches()).toHaveLength(1)
  })

  it.each(['interrupted', 'unknown'] as const)(
    'reports native %s honestly to the supervisor without dispatching again',
    async (status) => {
      const f = await organizationReportFixture([
        {
          id: 'native-status',
          event: status === 'interrupted' ? 'execution_interrupted' : 'execution_unverifiable',
          targetRoleIds: [],
          includeSupervisor: true
        }
      ])
      const target = f.kernel.getN8nReviewLaunch(f.runId)!.targets[0]!
      f.findManagedRequest.mockImplementation((agentId, key) =>
        agentId === target.binding.managedAgentId
          ? {
              hostKey: 'local',
              binding: target.binding,
              id: 'task',
              idempotencyKey: key,
              text: 'task',
              status,
              turnId: 'turn',
              createdAt: f.now,
              updatedAt: f.now
            }
          : null
      )
      await f.tasks.reconcileFeedback()
      expect(f.notices()).toHaveLength(1)
      expect(f.notices()[0].subjectAgentId).toBe('coordinator')
      expect(f.notices()[0].body).toContain(
        status === 'interrupted' ? 'was interrupted' : 'not proof of process exit'
      )
      expect(f.kernel.listN8nReviewLaunches()).toHaveLength(1)
    }
  )
  it('delivers the verified executor report to its current supervisor once, without another review', async () => {
    const f = await organizationReportFixture([
      { id: 'report', event: 'execution_reported', targetRoleIds: [], includeSupervisor: true }
    ])
    const launch = f.kernel.getN8nReviewLaunch(f.runId)!
    const draft = {
      title: 'Report',
      body: 'Work result',
      artifactPath: 'report.json',
      report: {
        summary: 'Finished assigned work',
        verification: 'Two relevant checks passed',
        openIssues: []
      }
    }
    writeFileSync(
      join(f.agents.find((agent) => agent.id === 'executor')!.workspacePath!, 'report.json'),
      JSON.stringify(draft)
    )
    const items: NativeChatQueueItem[] = []
    await completeReviewFixture(
      f,
      f.runId,
      'executor',
      launch.definition.nodes[0]!.task!.prompt.replace(
        '{{roundInput}}',
        JSON.stringify(launch.roundInput)
      ),
      draft,
      items
    )
    const launches = f.kernel.listN8nReviewLaunches().length
    await f.tasks.reconcileFeedback()
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(1)
    expect(f.notices()[0]).toMatchObject({ subjectAgentId: 'coordinator' })
    expect(f.notices()[0].body).toContain('Finished assigned work')
    expect(f.notices()[0].body).toContain('Two relevant checks passed')
    expect(f.notices()[0].body).toContain('execution completion does not mean acceptance')
    expect(f.kernel.listN8nReviewLaunches()).toHaveLength(launches)
    f.directory.directoryRevision += 1
    await f.tasks.reconcileFeedback()
    expect(f.tasks.list().find((task) => task.contractId === f.task.contractId)?.error).toBeNull()
    expect(f.notices()).toHaveLength(1)
    f.directory.roles[0]!.primaryAgentId = 'reviewer'
    f.directory.agents
      .find((agent) => agent.agentId === 'reviewer')!
      .assignments[0]!.roleIds.push('lead')
    await f.tasks.reconcileFeedback()
    expect(f.notices().at(-1)?.subjectAgentId).toBe('reviewer')
  })

  it('reminds a supervisor about missing progress using evidence time, without declaring exit', async () => {
    const f = await organizationReportFixture([
      {
        id: 'silence',
        event: 'execution_unresponsive',
        targetRoleIds: [],
        includeSupervisor: true,
        afterSeconds: 60
      }
    ])
    const target = f.kernel.getN8nReviewLaunch(f.runId)!.targets[0]!
    f.findManagedRequest.mockImplementation((agentId, key) =>
      agentId === target.binding.managedAgentId
        ? {
            hostKey: 'local',
            binding: target.binding,
            id: 'same-task',
            idempotencyKey: key,
            text: 'task',
            status: 'working',
            turnId: 'turn',
            createdAt: f.now,
            updatedAt: f.now,
            lastProgressAt: f.now
          }
        : null
    )
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(0)
    f.advance(61)
    await f.tasks.reconcileFeedback()
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(1)
    expect(f.notices()[0].body).toContain('may still be working or waiting')
    expect(f.authority.get(f.runId)?.status).toBe('running')
  })
  it('does not call an actual approval wait unresponsive or retain reminders after revoke', async () => {
    const f = await organizationReportFixture([
      {
        id: 'silence',
        event: 'execution_unresponsive',
        targetRoleIds: [],
        includeSupervisor: true,
        afterSeconds: 60
      }
    ])
    const target = f.kernel.getN8nReviewLaunch(f.runId)!.targets[0]!
    f.findManagedRequest.mockImplementation((agentId, key) =>
      agentId === target.binding.managedAgentId
        ? {
            hostKey: 'local',
            binding: target.binding,
            id: 'task',
            idempotencyKey: key,
            text: 'task',
            status: 'working',
            turnId: 'turn',
            createdAt: f.now,
            updatedAt: f.now,
            lastProgressAt: f.now,
            awaitingApproval: true
          }
        : null
    )
    f.advance(300)
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(0)
    expect(f.tasks.hasPendingFeedback()).toBe(false)
    f.grants.revoke({ roomId: f.room.id, grantId: f.grant.grantId })
    expect(f.tasks.hasPendingFeedback()).toBe(false)
  })
})
