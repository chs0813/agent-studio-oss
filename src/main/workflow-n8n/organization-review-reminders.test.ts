import { describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { completeReviewFixture } from './n8n-review-output.fixture'
import { organizationReportFixture } from './organization-report-feedback.fixture'
import { observeOrganizationTaskFeedback } from './organization-feedback-observations'

describe('pending review and recovered report notifications', () => {
  it('reminds once about the existing queued reviewer and stops when that reviewer starts', async () => {
    const f = await organizationReportFixture([
      {
        id: 'review-delay',
        event: 'review_pending',
        targetRoleIds: [],
        includeSupervisor: true,
        afterSeconds: 60
      }
    ])
    const launch = f.kernel.getN8nReviewLaunch(f.runId)!
    const draft = {
      title: 'Result',
      body: 'Work',
      artifactPath: 'report.json',
      report: { summary: 'Finished', verification: 'Checked', openIssues: [] }
    }
    writeFileSync(
      join(f.agents.find((a) => a.id === 'executor')!.workspacePath!, 'report.json'),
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
    expect(f.tasks.hasPendingFeedback()).toBe(true)
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(0)
    f.advance(61)
    await f.tasks.reconcileFeedback()
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(1)
    expect(f.notices()[0].body).toContain('do not dispatch another review')
    expect(f.kernel.listN8nReviewLaunches()).toHaveLength(1)
    const original = f.authority.get(f.runId)!
    const running = {
      ...original,
      nodes: original.nodes.map((n) =>
        n.nodeId === 'reviewer' ? { ...n, status: 'running' as const } : n
      )
    }
    vi.spyOn(f.authority, 'get').mockReturnValue(running)
    expect(f.tasks.hasPendingFeedback()).toBe(false)
    await f.tasks.reconcileFeedback()
    expect(f.notices()).toHaveLength(1)
    const intent = f.kernel
      .listWorkflowReviewIntents()
      .find((entry) => entry.workflowRunId === f.runId)!
    const contract = f.kernel.getWorkflowReviewContract(f.task.contractId)!
    const json = JSON.stringify(draft)
    for (const reply of [
      json,
      `\`\`\`json\n${json}\n\`\`\``,
      `Result:\n\`\`\`json\n${json}\n\`\`\``
    ]) {
      const events = observeOrganizationTaskFeedback({
        intent,
        run: original,
        contract: { ...contract, status: 'delivered' },
        readResult: () => reply
      })
      expect(
        events.some((event) => event.event === 'execution_reported'),
        reply
      ).toBe(true)
      expect(events.find((event) => event.event === 'execution_reported')?.detail).toContain(
        'Review status: delivered'
      )
      expect(
        events.some((event) =>
          ['review_pending', 'execution_report_missing', 'execution_unresponsive'].includes(
            event.event
          )
        )
      ).toBe(false)
    }
    for (const reply of [
      `{}\n\`\`\`json\n${json}\n\`\`\``,
      `\`\`\`json\n${json}\n\`\`\`\n\`\`\`json\n{}\n\`\`\``
    ]) {
      const events = observeOrganizationTaskFeedback({
        intent,
        run: original,
        contract: { ...contract, status: 'delivered' },
        readResult: () => reply
      })
      expect(
        events.some((event) => event.event === 'execution_reported'),
        reply
      ).toBe(false)
    }
  })
})
