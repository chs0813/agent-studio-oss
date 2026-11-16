import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  reviewExecutorTask as executor,
  reviewReviewerTask as reviewer,
  reviewWorkflowOptions as options
} from './n8n-review-workflow.fixture'
import { buildN8nReviewTaskWorkflow } from './n8n-review-task-workflow'

function submittedText(
  role: string,
  draft?: unknown,
  roundInput: unknown = options.roundInput,
  reviewOrigin?: { intentId: string; workflowRunId: string }
) {
  const flow = buildN8nReviewTaskWorkflow({ ...options, roundInput, reviewOrigin })
  const node = flow.nodes.find((entry) => entry.name === `${role}: Submit native task`)
  const body = node?.parameters.jsonBody
  if (typeof body !== 'string') {
    throw new Error('missing_submission')
  }
  const identities = {
    'Executor: Native task identity': { managedAgentId: 'executor-agent', nodeId: 'draft-node' },
    'Reviewer: Native task identity': { managedAgentId: 'reviewer-agent', nodeId: 'review-node' }
  }
  const result: unknown = runInNewContext(body.slice(3, -2).trim(), {
    $: (name: keyof typeof identities | 'Executor: Read native output') => ({
      first: () => ({
        json:
          name === 'Executor: Read native output'
            ? { output: { valueRefs: [{ kind: 'inline_json', value: draft }] } }
            : identities[name]
      })
    })
  })
  if (typeof result !== 'string') {
    throw new Error('invalid_submission')
  }
  return JSON.parse(result)
}

describe('n8n review with existing native Agent tasks', () => {
  it('forwards review origin only on admission, without adding caller-selected output scope', () => {
    const reviewOrigin = { intentId: 'intent-{{literal}}', workflowRunId: 'review-run' }
    for (const role of ['Executor', 'Reviewer']) {
      expect(
        submittedText(role, { draft: 'bytes' }, options.roundInput, reviewOrigin).reviewOrigin
      ).toEqual(reviewOrigin)
    }
    const flow = buildN8nReviewTaskWorkflow({ ...options, reviewOrigin })
    for (const node of flow.nodes.filter(
      (node) =>
        node.name.endsWith('Read native receipt') || node.name.endsWith('Read native output')
    )) {
      expect(node.parameters.jsonBody).not.toContain('reviewOrigin')
      expect(node.parameters.jsonBody).not.toContain('workflowRunId')
    }
  })
  it('connects the reviewer only after the executor output and keeps each native receipt loop', () => {
    const flow = buildN8nReviewTaskWorkflow(options)
    expect(new Set(flow.nodes.map((node) => node.id)).size).toBe(flow.nodes.length)
    expect(new Set(flow.nodes.map((node) => node.name)).size).toBe(flow.nodes.length)
    expect(flow.nodes.filter((node) => node.type === 'n8n-nodes-base.manualTrigger')).toHaveLength(
      1
    )
    expect(flow.connections['Executor: Native result'].main[0][0].node).toBe(
      'Reviewer: Native task identity'
    )
    for (const role of ['Executor', 'Reviewer']) {
      expect(flow.connections[`${role}: Still running?`].main[0][0].node).toBe(
        `${role}: Await native receipt`
      )
      expect(flow.connections[`${role}: Still running?`].main[1][0].node).toBe(
        `${role}: Native failure`
      )
    }
  })

  it('uses the main-derived neutral round value without reinterpreting its prompt', () => {
    expect(submittedText('Executor').text).toBe(
      `Write the draft. Round: ${JSON.stringify(options.roundInput)}`
    )
  })

  it('passes actual draft bytes as data, including placeholders, quotes and selector text', () => {
    const draft = {
      title: '{{draft}} $(\'Native task identity\') "quoted"',
      nested: { value: '}}' }
    }
    const body = submittedText('Reviewer', draft)
    const rendered = JSON.stringify(draft)
    expect(body.text).toBe(`Review exactly ${rendered}. Preserve ${rendered} in receivedDraft.`)
    expect(body.managedAgentId).toBe('reviewer-agent')
    expect(body.nodeId).toBe('review-node')
  })

  it('refuses a missing draft instead of submitting the word undefined', () => {
    expect(() => submittedText('Reviewer')).toThrow('n8n_review_draft_output_missing')
  })

  it('refuses bindings that point elsewhere or add a second unresolved input', () => {
    expect(() =>
      buildN8nReviewTaskWorkflow({
        ...options,
        reviewer: {
          ...options.reviewer,
          task: {
            ...reviewer,
            bindings: { draft: { kind: 'node_output', nodeId: 'other-node', port: 'result' } }
          }
        }
      })
    ).toThrow('n8n_review_draft_binding_unsupported')
    expect(() =>
      buildN8nReviewTaskWorkflow({
        ...options,
        reviewer: {
          ...options.reviewer,
          task: { ...reviewer, prompt: 'Review {{draft}} {{other}}' }
        }
      })
    ).toThrow('n8n_review_task_binding_unsupported')
    expect(() =>
      buildN8nReviewTaskWorkflow({
        ...options,
        reviewer: { ...options.reviewer, task: { ...reviewer, bindings: {} } }
      })
    ).toThrow('n8n_review_task_unsupported')
  })

  it('uses a complete, main-derived rework input rather than the previous neutral round', () => {
    const roundInput = {
      round: 1,
      previousDraftRefId: 'previous-draft',
      previousDraftSha256: `sha256:${'a'.repeat(64)}`,
      reviewRefId: 'previous-review',
      decision: 'rework',
      reasons: 'Correct the missing section.'
    }
    expect(submittedText('Executor', undefined, roundInput).text).toBe(
      `Write the draft. Round: ${JSON.stringify(roundInput)}`
    )
  })

  it('refuses unsupported task semantics and incomplete rework before creating any workflow', () => {
    expect(() =>
      buildN8nReviewTaskWorkflow({
        ...options,
        reviewer: { ...options.reviewer, task: { ...reviewer, targetAgentId: 'executor-agent' } }
      })
    ).toThrow('n8n_review_roles_not_distinct')
    expect(() =>
      buildN8nReviewTaskWorkflow({
        ...options,
        executor: { ...options.executor, task: { ...executor, maxAttempts: 2 } }
      })
    ).toThrow('n8n_review_task_unsupported')
    expect(() =>
      buildN8nReviewTaskWorkflow({ ...options, roundInput: { ...options.roundInput, round: 1 } })
    ).toThrow()
  })
})
