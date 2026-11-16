import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reviewAuthorityFixture } from './n8n-review-authority.fixture'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { checkWorkBuddySessionBinding } from '../native-session/workbuddy-session-binding'
import { N8nReviewNativeSessions } from './n8n-review-session-preparation'
import {
  buildN8nReviewTaskDefinition,
  hashN8nReviewTaskDefinition
} from './n8n-review-task-definition'

const fixtures: ReturnType<typeof reviewAuthorityFixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    f.close()
    rmSync(f.agents[0]!.workspacePath!, { recursive: true, force: true })
  }
})

function fixture() {
  const f = reviewAuthorityFixture()
  fixtures.push(f)
  const definition = buildN8nReviewTaskDefinition({
    workflowId: 'isolated-flow',
    title: 'Task',
    prompt: 'Write a report',
    reviewCriteria: 'Check it',
    executor: f.agents[1]!,
    reviewer: f.agents[2]!
  })
  const intent = {
    ...f.intent,
    intentId: 'isolated-intent',
    contractId: 'isolated-contract',
    idempotencyKey: 'isolated-create',
    workflowId: definition.workflowId,
    executionPlanHash: hashN8nReviewTaskDefinition(definition),
    n8nTask: { projectId: 'project', definition }
  }
  f.dispatcher.prepare(intent)
  const create = vi.fn<NonNullable<typeof f.adapter.createSession>>(async (source) => ({
    runtimeSessionId: `child-${source.managedAgentId}`,
    providerSessionId: `child-${source.managedAgentId}`
  }))
  f.adapter.createSession = create
  return {
    ...f,
    call: { ...f.call, request: { ...f.call.request, contractId: intent.contractId } },
    create,
    definition
  }
}

describe('new review tasks use independently owned native sessions', () => {
  it('lets WorkBuddy inherit its native source without resuming that SID in the new workspace', async () => {
    const f = fixture()
    const reviewer = f.agents.find((agent) => agent.id === 'reviewer')
    if (!reviewer) {
      throw new Error('fixture_reviewer_missing')
    }
    reviewer.system = 'workbuddy'
    reviewer.providerSession = { key: 'session_id', id: 'reviewer-session' }
    const sourceControls = vi.fn(async () => {
      throw new Error('native_session_binding_conflict')
    })
    f.adapters.set('workbuddy', {
      ...f.adapter,
      getSessionControls: sourceControls,
      createSession: f.create
    })
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const target = f.kernel
      .getN8nReviewLaunch(workflowRunId)
      ?.targets.find((value) => value.nodeId === 'reviewer')
    expect(sourceControls).not.toHaveBeenCalled()
    expect(target?.binding).toMatchObject({
      agent: 'workbuddy',
      sourceSessionId: 'reviewer-session',
      sessionId: 'child-reviewer',
      cwd: reviewer.workspacePath
    })
    expect(target?.sessionCreation?.state).toBe('ready')
  })

  it('preserves the native creation lineage through metadata and control setup', async () => {
    const f = fixture()
    const children = new Map<string, NativeSessionBinding>()
    f.create.mockImplementation(async (binding) => {
      const sessionId = `child-${binding.managedAgentId}`
      children.set(sessionId, { ...binding, agent: 'workbuddy', sessionId })
      return { runtimeSessionId: sessionId, providerSessionId: sessionId }
    })
    f.adapter.ensureCreatedSession = async (binding) => {
      checkWorkBuddySessionBinding(
        { ...binding, agent: 'workbuddy' },
        { binding: children.get(binding.sessionId)! }
      )
    }
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.getN8nReviewLaunch(workflowRunId)!
    for (const target of launch.targets) {
      expect(target.binding.sourceSessionId).toBe(target.sessionCreation?.sourceBinding.sessionId)
      expect(target.sessionCreation?.state).toBe('ready')
    }
  })

  it.each([false, true])(
    'recovers legacy child lineage only before engine creation (requested: %s)',
    async (engineRequested) => {
      const f = fixture()
      f.adapter.ensureCreatedSession = async () => {
        throw new Error('metadata unavailable')
      }
      await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
      const launch = f.kernel.listN8nReviewLaunches()[0]!
      const legacy = fixture()
      const pending = {
        ...launch,
        targets: launch.targets.map((target) => ({
          ...target,
          binding: target.sessionCreation!.sourceBinding,
          sessionCreation: { ...target.sessionCreation!, state: 'pending' as const }
        }))
      }
      legacy.kernel.putN8nReviewLaunch(pending)
      legacy.kernel.putN8nReviewLaunch({
        ...pending,
        targets: pending.targets.map((target) => ({
          ...target,
          sessionCreation: { ...target.sessionCreation, state: 'creating' as const }
        }))
      })
      const bound = legacy.kernel.putN8nReviewLaunch({
        ...launch,
        targets: pending.targets.map((target) => ({
          ...target,
          binding: { ...target.binding, sessionId: `child-${target.binding.managedAgentId}` },
          sessionCreation: { ...target.sessionCreation, state: 'bound' as const }
        }))
      })
      legacy.adapter.ensureCreatedSession = async (binding) => {
        expect(binding.sourceSessionId).toBe(`${binding.managedAgentId}-session`)
      }
      if (engineRequested) {
        const requested = legacy.kernel.putN8nReviewLaunch({
          ...bound,
          engineCreationRequestedAt: '2026-10-06T00:00:01Z'
        })
        await expect(
          new N8nReviewNativeSessions(legacy.kernel, legacy.adapters).prepare(requested)
        ).rejects.toThrow()
        expect(legacy.create).not.toHaveBeenCalled()
        expect(legacy.kernel.getN8nReviewLaunch(bound.workflowRunId)?.targets[0]?.binding).toEqual(
          bound.targets[0]?.binding
        )
        return
      }
      const prepared = await new N8nReviewNativeSessions(legacy.kernel, legacy.adapters).prepare(
        bound
      )
      expect(legacy.create).not.toHaveBeenCalled()
      expect(prepared.targets.every((target) => target.sessionCreation?.state === 'ready')).toBe(
        true
      )
      expect(() =>
        legacy.kernel.putN8nReviewLaunch({
          ...prepared,
          targets: prepared.targets.map((target) => ({
            ...target,
            binding: { ...target.binding, sourceSessionId: 'another-parent' }
          }))
        })
      ).toThrow()
    }
  )

  it('persists creation before the provider call and freezes children without changing Agent defaults', async () => {
    const f = fixture()
    const original = structuredClone(f.agents)
    f.create.mockImplementation(async (source) => {
      const saved = f.kernel.listN8nReviewLaunches()[0]!
      expect(saved.engineWorkflow).toBeUndefined()
      expect(
        saved.targets.find((target) => target.binding.managedAgentId === source.managedAgentId)
      ).toMatchObject({ sessionCreation: { state: 'creating' } })
      return { runtimeSessionId: `child-${source.managedAgentId}` }
    })
    const result = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.getN8nReviewLaunch(result.workflowRunId)!
    expect(launch.targets.map((target) => target.binding.sessionId)).toEqual([
      'child-executor',
      'child-reviewer'
    ])
    expect(launch.targets.every((target) => target.sessionCreation?.state === 'ready')).toBe(true)
    expect(f.create).toHaveBeenCalledTimes(2)
    expect(f.agents).toEqual(original)
    expect(
      f.create.mock.calls.every(([binding]) => !binding.transcriptPath && binding.sourceSessionId)
    ).toBe(true)
  })

  it('keeps an uncertain creation recorded and never creates again on replay', async () => {
    const f = fixture()
    f.create.mockRejectedValue(new Error('provider response lost'))
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
    expect(f.kernel.listN8nReviewLaunches()[0]?.targets[0]).toMatchObject({
      sessionCreation: { state: 'creating' }
    })
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
    expect(f.create).toHaveBeenCalledTimes(1)
    expect(f.kernel.listN8nReviewLaunches()[0]?.engineWorkflow).toBeUndefined()
  })

  it('requires the original Hermes durable provider SID rather than saving its runtime handle', async () => {
    const f = fixture()
    f.agents[2]!.system = 'hermes'
    f.adapters.set('hermes', f.adapter)
    f.create.mockImplementation(async (binding) => ({
      runtimeSessionId: `runtime-${binding.managedAgentId}`
    }))
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
    const launch = f.kernel.listN8nReviewLaunches()[0]!
    expect(launch.targets[1]).toMatchObject({
      binding: { sessionId: 'reviewer-session' },
      sessionCreation: { state: 'creating' }
    })
    expect(launch.engineWorkflow).toBeUndefined()
  })

  it('rejects a provider returning the parent SID without publishing an executable graph', async () => {
    const f = fixture()
    f.create.mockImplementation(async (binding) => ({ runtimeSessionId: binding.sourceSessionId! }))
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
    expect(f.kernel.listN8nReviewLaunches()[0]?.engineWorkflow).toBeUndefined()
    expect(f.create).toHaveBeenCalledTimes(1)
  })

  it('maps actual source model, reasoning and permissions onto the child through native controls', async () => {
    const f = fixture()
    f.adapter.getSessionControls = vi.fn(async () => ({
      reportedModel: { id: 'configured-current', source: 'session-configuration' as const },
      options: [
        {
          id: 'effort',
          category: 'thought_level' as const,
          label: 'Reasoning',
          kind: {
            type: 'select' as const,
            currentValue: 'high',
            choices: [{ value: 'high', label: 'High' }]
          },
          transport: 'agent-session' as const,
          valueSource: 'reported' as const,
          settable: true
        },
        {
          id: 'permissionMode',
          category: 'mode' as const,
          label: 'Permissions',
          kind: {
            type: 'select' as const,
            currentValue: 'manual',
            choices: [{ value: 'manual', label: 'Manual' }]
          },
          transport: 'agent-session' as const,
          valueSource: 'applied' as const,
          settable: true
        }
      ],
      commands: [],
      approvals: []
    }))
    const set = vi.fn(async () => ({ options: [], commands: [], approvals: [] }))
    f.adapter.setSessionControl = set
    const { workflowRunId } = await f.dispatcher.dispatch(f.call)
    const launch = f.kernel.getN8nReviewLaunch(workflowRunId)!
    expect(launch.targets[0]?.binding).toMatchObject({
      model: 'configured-current',
      effort: 'high'
    })
    expect(f.create.mock.calls[0]?.[0]).toMatchObject({
      model: 'configured-current',
      effort: 'high'
    })
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'child-executor' }),
      'permissionMode',
      'manual'
    )
  })

  it('persists a created SID before metadata setup, without publishing or recreating on failure', async () => {
    const f = fixture()
    const ensure = vi.fn<NonNullable<typeof f.adapter.ensureCreatedSession>>(async () => {
      throw new Error('metadata unavailable')
    })
    f.adapter.ensureCreatedSession = ensure
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
    const launch = f.kernel.listN8nReviewLaunches()[0]!
    expect(launch.targets[0]).toMatchObject({
      binding: { sessionId: 'child-executor' },
      sessionCreation: { state: 'bound' }
    })
    expect(launch.engineWorkflow).toBeUndefined()
    await expect(f.dispatcher.dispatch(f.call)).rejects.toThrow()
    expect(f.create).toHaveBeenCalledTimes(1)
    expect(() =>
      f.kernel.putN8nReviewLaunch({
        ...launch,
        targets: launch.targets.map((target) => ({
          ...target,
          binding: { ...target.binding, sessionId: 'replacement' }
        }))
      })
    ).toThrow()
    ensure.mockImplementation(async () => {})
    const resumed = await f.dispatcher.dispatch(f.call)
    expect(f.kernel.getN8nReviewLaunch(resumed.workflowRunId)?.targets[0]).toMatchObject({
      binding: { sessionId: 'child-executor' },
      sessionCreation: { state: 'ready' }
    })
    expect(
      f.create.mock.calls.filter(([binding]) => binding.managedAgentId === 'executor')
    ).toHaveLength(1)
    expect(f.create).toHaveBeenCalledTimes(2)
  })
})
