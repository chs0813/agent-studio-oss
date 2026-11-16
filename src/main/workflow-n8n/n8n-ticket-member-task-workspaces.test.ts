import { expect, it } from 'vitest'
import { buildN8nReviewTaskDefinition } from './n8n-review-task-definition'
import { prepareN8nReviewTaskWorkspaces } from './n8n-review-task-workspaces'
import { N8nReviewTaskCreateSchema } from '../../shared/workflow-n8n-review-task'

const base = {
  workflowId: 'member-task',
  title: '成员任务',
  prompt: '修复已报告问题',
  reviewCriteria: '附测试',
  executor: { id: 'engineer', workspaceId: 'folder:member' },
  reviewer: { id: 'manager', workspaceId: 'folder:manager' }
}
const request = N8nReviewTaskCreateSchema.parse({
  projectId: 'legacy-project',
  roomId: 'room',
  coordinatorAgentId: 'coordinator',
  executorAgentId: 'engineer',
  reviewerAgentId: 'reviewer',
  title: 'schema fixture',
  prompt: 'work',
  reviewCriteria: 'check',
  authorizeCoordinator: true,
  idempotencyKey: 'fixture'
})

it('builds one isolated executor for lead_review, requiring the report, branch, commit and tests', () => {
  const definition = buildN8nReviewTaskDefinition({ ...base, reviewMode: 'lead_review' })
  expect(definition.nodes).toHaveLength(1)
  expect(definition.nodes[0]?.task).toMatchObject({
    targetAgentId: 'engineer',
    workspaceId: 'folder:member',
    nativeSessionMode: 'isolated'
  })
  const output = definition.nodes[0]?.task?.output
  expect(output?.schema?.required).toEqual(
    expect.arrayContaining(['report', 'branch', 'commit', 'tests'])
  )
  expect(definition.nodes[0]?.task?.prompt).toContain('branch')
})

it('resolves the ticket executor workspace for a one-node graph using the existing selector seam', async () => {
  const definition = buildN8nReviewTaskDefinition({ ...base, reviewMode: 'lead_review' })
  const seen: string[] = []
  const result = await prepareN8nReviewTaskWorkspaces({
    request: { ...request, executorWorkspaceId: 'folder:ticket', workspaceMode: 'reuse' },
    definition,
    reviewMode: 'lead_review',
    resolve: async (workspaceId) => {
      seen.push(workspaceId)
      return { workspaceId, cwd: process.cwd(), executionHostId: 'local' }
    }
  })
  expect(result.definition.nodes).toHaveLength(1)
  expect(result.definition.nodes[0]?.task?.workspaceId).toBe('folder:ticket')
  expect(seen).toEqual(['folder:ticket'])
})

it('still refuses a one-node graph on the legacy independent-review path', async () => {
  const definition = buildN8nReviewTaskDefinition(base)
  await expect(
    prepareN8nReviewTaskWorkspaces({
      request,
      definition: { ...definition, nodes: definition.nodes.slice(0, 1) }
    })
  ).rejects.toThrow('n8n_review_graph_unsupported')
  expect(
    N8nReviewTaskCreateSchema.safeParse({ ...request, reviewerAgentId: request.coordinatorAgentId })
      .success
  ).toBe(false)
})
