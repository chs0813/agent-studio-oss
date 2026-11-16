import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { reviewWorkflowOptions } from '../workflow-n8n/n8n-review-workflow.fixture'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})
const versionId = '11111111-1111-4111-8111-111111111111'
const launch = {
  workflowRunId: 'review-run',
  intentId: 'intent',
  correlationId: 'correlation',
  definitionVersion: 1,
  executionPlanHash: `sha256:${'a'.repeat(64)}`,
  engineConnectionId: 'engine',
  bridge: {
    connectionId: 'bridge',
    url: 'http://127.0.0.1:4781',
    credential: { id: 'credential', name: 'Bridge' }
  },
  webhookPath: 'studio-automation-review-owned',
  createdAt: '2026-10-06T00:00:00Z',
  roundInput: reviewWorkflowOptions.roundInput,
  definition: {
    schemaVersion: 1,
    workflowId: 'source',
    title: 'Review',
    nodes: [
      {
        id: 'draft-node',
        kind: 'task',
        title: 'Draft',
        dependsOn: [],
        task: reviewWorkflowOptions.executor.task
      },
      {
        id: 'review-node',
        kind: 'task',
        title: 'Review',
        dependsOn: ['draft-node'],
        task: reviewWorkflowOptions.reviewer.task
      }
    ]
  },
  targets: ['executor', 'reviewer'].map((role) => ({
    role,
    nodeId: role === 'executor' ? 'draft-node' : 'review-node',
    binding: {
      agent: role === 'executor' ? 'codex' : 'grok',
      managedAgentId: `${role}-agent`,
      sessionId: `${role}-session`,
      cwd: '/workspace'
    },
    authority: { executionHostId: 'local', approvedRoot: '/workspace' }
  }))
}
const execution = {
  engineConnectionId: 'engine',
  workflowId: 'original-flow',
  versionId,
  executionId: 'original-execution'
}
const evidence = {
  id: execution.executionId,
  workflowId: execution.workflowId,
  workflowVersionId: versionId,
  status: 'running',
  mode: 'webhook',
  startedAt: '2026-10-06T00:00:01Z',
  stoppedAt: null
}

describe('main frozen review launch on the existing kernel database', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'preserves frozen native bindings for %s in the common journal',
    (system) => {
      const repository = new CollaborationKernelRepository(':memory:')
      cleanups.push(() => repository.close())
      const incoming = {
        ...launch,
        targets: launch.targets.map((target) => ({
          ...target,
          binding: { ...target.binding, agent: system }
        }))
      }
      repository.putN8nReviewLaunch(incoming)
      expect(repository.getN8nReviewLaunch('review-run')?.targets).toEqual(incoming.targets)
    }
  )

  it('retains an original terminal observation when an earlier in-flight probe arrives late', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    cleanups.push(() => repository.close())
    const bound = {
      ...launch,
      engineWorkflow: { workflowId: execution.workflowId, versionId },
      triggerRequestedAt: evidence.startedAt,
      execution,
      engineEvidence: evidence
    }
    repository.putN8nReviewLaunch(bound)
    const terminal = repository.putN8nReviewLaunch({
      ...bound,
      engineEvidence: { ...evidence, status: 'success', stoppedAt: '2026-10-06T00:00:02Z' },
      observedAt: '2026-10-06T00:00:02Z'
    })
    expect(
      repository.putN8nReviewLaunch({ ...bound, observedAt: '2026-10-06T00:00:03Z' }).engineEvidence
    ).toEqual(terminal.engineEvidence)
    expect(() =>
      repository.putN8nReviewLaunch({ ...bound, engineEvidence: { ...evidence, status: 'error' } })
    ).toThrow('n8n_review_engine_terminal_conflict')
    expect(repository.getN8nReviewLaunch('review-run')?.engineEvidence).toEqual(
      terminal.engineEvidence
    )
  })
  it('retains an attempted trigger and original execution identity across restart without downgrading them', () => {
    const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-launch-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'kernel.db')
    let repository = new CollaborationKernelRepository(path)
    cleanups.push(() => repository.close())
    repository.putN8nReviewLaunch(launch)
    repository.putN8nReviewLaunch({
      ...launch,
      engineWorkflow: { workflowId: execution.workflowId, versionId }
    })
    const attempted = repository.putN8nReviewLaunch({
      ...repository.getN8nReviewLaunch('review-run'),
      triggerRequestedAt: '2026-10-06T00:00:01Z'
    })
    repository.putN8nReviewLaunch({ ...attempted, execution, engineEvidence: evidence })
    repository.close()
    repository = new CollaborationKernelRepository(path)
    expect(repository.putN8nReviewLaunch(launch)).toMatchObject({
      execution,
      triggerRequestedAt: attempted.triggerRequestedAt
    })
    expect(
      repository.putN8nReviewLaunch({
        ...launch,
        execution: undefined,
        triggerRequestedAt: undefined,
        engineWorkflow: undefined
      })
    ).toMatchObject({
      execution,
      triggerRequestedAt: attempted.triggerRequestedAt,
      engineWorkflow: attempted.engineWorkflow
    })
    expect(repository.listN8nReviewLaunches()).toHaveLength(1)
  })

  it('rejects a changed admission, a second trigger attempt, a different workflow or execution, and false engine evidence', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    cleanups.push(() => repository.close())
    const original = repository.putN8nReviewLaunch({
      ...launch,
      engineWorkflow: { workflowId: execution.workflowId, versionId },
      execution,
      triggerRequestedAt: '2026-10-06T00:00:01Z',
      engineEvidence: evidence
    })
    for (const changed of [
      { ...original, engineConnectionId: 'other' },
      { ...original, triggerRequestedAt: '2026-10-06T00:00:02Z' },
      { ...original, engineWorkflow: { workflowId: 'other', versionId } },
      { ...original, execution: { ...execution, executionId: 'other' } },
      { ...original, engineEvidence: { ...evidence, id: 'other' } },
      {
        ...original,
        targets: original.targets.map((target) => ({
          ...target,
          binding: { ...target.binding, sessionId: 'other' }
        }))
      }
    ]) {
      expect(() => repository.putN8nReviewLaunch(changed)).toThrow()
    }
    expect(repository.getN8nReviewLaunch('review-run')).toEqual(original)
  })
})
