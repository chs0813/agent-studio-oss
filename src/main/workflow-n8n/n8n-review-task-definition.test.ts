import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reviewAuthorityFixture } from './n8n-review-authority.fixture'
import {
  buildN8nReviewTaskDefinition,
  hashN8nReviewTaskDefinition
} from './n8n-review-task-definition'

const fixtures: ReturnType<typeof reviewAuthorityFixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    f.close()
    const path = f.agents[0]?.workspacePath
    if (path) {
      rmSync(path, { recursive: true, force: true })
    }
  }
})

describe('new n8n review tasks without retired V2 authoring', () => {
  function task() {
    const f = reviewAuthorityFixture()
    fixtures.push(f)
    const definition = buildN8nReviewTaskDefinition({
      workflowId: 'product-flow',
      title: 'Project task',
      prompt: 'Write a report',
      reviewCriteria: 'Check the sources',
      executor: f.agents.find((a) => a.id === 'executor')!,
      reviewer: f.agents.find((a) => a.id === 'reviewer')!
    })
    const intent = {
      ...f.intent,
      intentId: 'product-intent',
      contractId: 'product-contract',
      workflowId: definition.workflowId,
      idempotencyKey: 'product-create',
      executionPlanHash: hashN8nReviewTaskDefinition(definition),
      n8nTask: { projectId: 'project', definition }
    }
    return { f, definition, intent }
  }

  it('freezes a new task and sends it through the existing n8n launch owner', async () => {
    const { f, definition, intent } = task()
    expect(f.kernel.getPublishedWorkflowDefinition('product-flow', 1)).toBeNull()
    f.dispatcher.prepare(intent)
    const start = vi.spyOn(f.authority, 'startPrepared')
    const result = await f.dispatcher
      .dispatch({
        ...f.call,
        request: { ...f.call.request, contractId: intent.contractId }
      })
      .catch(async (error) => {
        await start.mock.results[0]?.value
        throw error
      })
    expect(f.startPrepared).not.toHaveBeenCalled()
    expect(f.kernel.getN8nReviewLaunch(result.workflowRunId)?.definition).toEqual(definition)
    expect(f.kernel.getWorkflowReviewIntent(intent.intentId)?.n8nTask).toEqual(intent.n8nTask)
    expect(definition.nodes[0]?.task?.bindings).toEqual({
      roundInput: { kind: 'review_round_input' }
    })
    expect(definition.nodes[1]?.task?.prompt).toContain('Check the sources')
  })

  it('refuses a changed frozen definition before any launch', () => {
    const { f, intent } = task()
    intent.n8nTask.definition.title = 'Changed after hashing'
    expect(() => f.dispatcher.prepare(intent)).toThrow('room_review_plan_denied')
    expect(f.kernel.getWorkflowReviewIntent(intent.intentId)).toBeNull()
  })

  it('rejects template tokens in user instructions rather than interpreting them', () => {
    const { f } = task()
    expect(() =>
      buildN8nReviewTaskDefinition({
        workflowId: 'flow',
        title: 'Task',
        prompt: 'Use {{otherTask}}',
        reviewCriteria: 'Check',
        executor: f.agents[0]!,
        reviewer: f.agents[1]!
      })
    ).toThrow('n8n_review_instruction_template_unsupported')
  })

  it('replays a retained pre-isolation definition without changing its hash or masking changed instructions', () => {
    const { f, definition } = task()
    const legacy = structuredClone(definition)
    for (const node of legacy.nodes) {
      if (node.task) {
        delete node.task.nativeSessionMode
      }
    }
    const input = {
      workflowId: legacy.workflowId,
      title: legacy.title,
      prompt: 'Write a report',
      reviewCriteria: 'Check the sources',
      executor: f.agents[1]!,
      reviewer: f.agents[2]!,
      retainedDefinition: legacy
    }
    const replay = buildN8nReviewTaskDefinition(input)
    expect(replay).toEqual(legacy)
    expect(hashN8nReviewTaskDefinition(replay)).toBe(hashN8nReviewTaskDefinition(legacy))
    expect(
      hashN8nReviewTaskDefinition(
        buildN8nReviewTaskDefinition({ ...input, prompt: 'Changed task' })
      )
    ).not.toBe(hashN8nReviewTaskDefinition(legacy))
  })

  it.each(['codex', 'claude', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'uses the existing %s binding without a model override',
    async (system) => {
      const { f, intent } = task()
      f.agents.find((agent) => agent.id === 'reviewer')!.system = system
      f.adapters.set(system, f.adapter)
      f.dispatcher.prepare(intent)
      const { workflowRunId } = await f.dispatcher.dispatch({
        ...f.call,
        request: { ...f.call.request, contractId: intent.contractId }
      })
      const target = f.kernel
        .getN8nReviewLaunch(workflowRunId)
        ?.targets.find((t) => t.role === 'reviewer')
      expect(target?.binding.agent).toBe(system)
      expect(target?.binding).not.toHaveProperty('model')
    }
  )
})

it('asks the executor for every field its result schema requires', () => {
  const agent = { id: 'executor', workspaceId: 'folder' }
  for (const reviewMode of [undefined, 'lead_review', 'native_review'] as const) {
    const executor = buildN8nReviewTaskDefinition({
      workflowId: 'flow',
      title: 'Task',
      prompt: 'Pick an English name',
      reviewCriteria: 'Check the names',
      reviewMode,
      executor: agent,
      reviewer: { id: 'reviewer', workspaceId: 'folder' }
    }).nodes[0]?.task
    const output = executor?.output
    const required = output?.mode === 'structured' ? output.schema?.required : undefined
    expect(Array.isArray(required) && required.length).toBeTruthy()
    for (const field of Array.isArray(required) ? required : []) {
      expect(executor?.prompt).toContain(String(field))
    }
  }
})
