import { afterEach, describe, expect, it } from 'vitest'
import { evaluateTierEffect } from '../../shared/studio-config-effect'
import type { StudioModelObservation } from '../../shared/studio-model-observation'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioConfigEffect } from './studio-config-effect'

const at = '2026-11-04T10:00:00.000Z'
const turn = (model: string, observedAt: string) => ({
  id: model,
  source: 'assistant-message' as const,
  messageId: 'm',
  observedAt
})
const session = (lastExecutionModel: StudioModelObservation['lastExecutionModel']) => ({
  sessionId: 's1',
  scope: 'private' as const,
  model: 'claude-opus-5-5',
  source: 'default' as const,
  lastExecutionModel
})
const expected = { tier: 'strong' as const, model: 'claude-opus-5-5', at }
const saved = { tier: 'strong' as const, model: 'claude-opus-5-5' }

describe('tier effect states', () => {
  it('is only saved while no session exists', () => {
    expect(evaluateTierEffect({ agentId: 'a', expected, saved, observations: [] }).state).toBe(
      'saved'
    )
  })

  it('is pending, not effective, until a turn runs after the change', () => {
    const before = session(turn('claude-sonnet-5-5', '2026-11-04T09:00:00.000Z'))
    expect(
      evaluateTierEffect({ agentId: 'a', expected, saved, observations: [before] }).state
    ).toBe('pending')
    expect(
      evaluateTierEffect({ agentId: 'a', expected, saved, observations: [session(null)] }).state
    ).toBe('pending')
  })

  it('is effective when the next turn ran the expected model', () => {
    const after = session(turn('claude-opus-5-5', '2026-11-04T10:05:00.000Z'))
    expect(
      evaluateTierEffect({ agentId: 'a', expected, saved, observations: [after] })
    ).toMatchObject({ state: 'effective', problem: null })
  })

  it('fails when a turn after the change ran another model', () => {
    const after = session(turn('claude-sonnet-5-5', '2026-11-04T10:05:00.000Z'))
    expect(
      evaluateTierEffect({ agentId: 'a', expected, saved, observations: [after] })
    ).toMatchObject({
      state: 'failed',
      problem: { difference: expect.stringContaining('claude-sonnet-5-5') }
    })
  })

  it('reports drift with difference, source and fix when the saved tier was changed back', () => {
    const effect = evaluateTierEffect({
      agentId: 'a',
      expected,
      saved: { tier: 'standard', model: 'claude-sonnet-5-5' },
      observations: []
    })
    expect(effect.state).toBe('drift')
    expect(effect.problem?.difference).toContain('期望档位 strong')
    expect(effect.problem?.difference).toContain('保存值 standard')
    expect(effect.problem?.source).toContain(at)
    expect(effect.problem?.fix).toContain('studio_set_post_tier')
  })
})

describe('StudioConfigEffect', () => {
  let repository: RoomV2Repository | null = null
  afterEach(() => repository?.close())

  function fixture() {
    repository = new RoomV2Repository(':memory:')
    const directory: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      revision: 1,
      projects: [],
      roles: [],
      modelTiers: { claude: { strong: 'claude-opus-5-5', standard: 'claude-sonnet-5-5' } },
      profiles: [{ agentId: 'chief', revision: 1, assignments: [], modelTier: 'standard' }]
    }
    const agents: ManagedAgentInstance[] = [
      {
        id: 'chief',
        system: 'claude',
        displayName: '总管',
        workspaceId: 'w',
        workspacePath: null,
        createdAt: at,
        lastOpenedAt: null,
        tabId: null
      }
    ]
    const effect = new StudioConfigEffect({
      events: repository.runtimeEvents,
      directory: () => directory,
      agents: () => agents,
      observations: async () => [],
      now: () => new Date(at)
    })
    const alerts = () =>
      repository!.runtimeEvents.latest('alert', 'config-drift:chief')?.state ?? null
    return { effect, directory, alerts }
  }

  it('reads back the tier set through Studio and stays quiet on unrelated directory changes', async () => {
    const f = fixture()
    f.directory.profiles[0].modelTier = 'strong'
    f.effect.expectTier('chief', 'strong')
    await expect(f.effect.read('chief')).resolves.toMatchObject({
      expected: { tier: 'strong', model: 'claude-opus-5-5' },
      saved: { tier: 'strong', model: 'claude-opus-5-5' },
      state: 'saved'
    })
    f.directory.roles.push({ id: 'new-post', name: '新岗位', responsibilities: '' })
    f.effect.checkDrift()
    expect(f.alerts()).toBe('config_consistent')
  })

  it('raises one drift alert when the tier is put back by hand, and clears it once corrected', () => {
    const f = fixture()
    f.directory.profiles[0].modelTier = 'strong'
    f.effect.expectTier('chief', 'strong')
    f.directory.profiles[0].modelTier = 'standard'
    f.effect.checkDrift()
    f.effect.checkDrift()
    expect(f.alerts()).toBe('config_drift')
    const drifts = repository!.runtimeEvents
      .list({ kind: 'alert' })
      .filter((event) => event.state === 'config_drift')
    expect(drifts).toHaveLength(1)
    f.directory.profiles[0].modelTier = 'strong'
    f.effect.checkDrift()
    expect(f.alerts()).toBe('config_consistent')
  })
})
