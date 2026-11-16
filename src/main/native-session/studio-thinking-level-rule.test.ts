import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  displayedAgentModel,
  resolveTurnModelChoice,
  ruleThinkingLevel
} from '../../shared/studio-thinking-level'
import { ManagedAgentModelSettings } from './claude-agent-session-settings'
import { ClaudeNativeControls } from './claude-native-controls'
import { ClaudePermissionModeStore } from './claude-permission-mode-store'
import { CodexSessionControls } from './codex-session-controls'
import { NativeSessionApprovals } from './native-session-approvals'

describe('thinking level rule (user 2026-10-30: Opus medium, every other model high)', () => {
  it.each([
    ['claude-opus-5-5', 'medium'],
    ['opus', 'medium'],
    ['claude-opus-5-5[1m]', 'medium'],
    ['claude-sonnet-5-5', 'high'],
    ['claude-fable-5-1', 'high'],
    ['gpt-6.1-sol', 'high']
  ])('%s defaults to %s', (model, level) => {
    expect(ruleThinkingLevel(model)).toBe(level)
  })

  it('leaves an unknown model alone', () => {
    expect(ruleThinkingLevel(undefined)).toBeUndefined()
  })

  it('uses the turn binding before a saved choice, the rule, or the thread', () => {
    const binding = { managedAgentId: 'agent', model: 'existing-model', effort: 'low' }
    expect(
      resolveTurnModelChoice({
        binding,
        saved: { model: 'gpt-6.1-sol', effort: 'high' },
        recorded: { effort: 'medium' },
        ruleModelFallback: 'codex'
      })
    ).toEqual({ model: 'existing-model', effort: 'low' })
    expect(
      resolveTurnModelChoice({
        binding: { managedAgentId: 'agent' },
        saved: { effort: 'low' },
        recorded: { effort: 'medium' },
        ruleModelFallback: 'codex'
      }).effort
    ).toBe('low')
    expect(
      resolveTurnModelChoice({
        binding: { managedAgentId: 'agent' },
        recorded: { effort: 'medium' },
        ruleModelFallback: 'codex'
      }).effort
    ).toBe('high')
  })
})

describe('displayed agent model', () => {
  it.each([
    ['claude', 'opus', 'sonnet', 'opus'],
    ['codex', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.1-sol'],
    ['claude', undefined, 'haiku', 'haiku'],
    ['codex', undefined, 'gpt-6.1-sol', 'gpt-6.1-sol'],
    ['claude', undefined, undefined, null],
    ['codex', undefined, undefined, null]
  ] as const)('%s saved %s with tier %s shows %s', (system, saved, tier, expected) => {
    expect(displayedAgentModel({ system, savedModel: saved, tierModel: tier })).toBe(expected)
  })

  it('shows one Hermes or Grok default, and a saved model still wins', () => {
    const hermesDefault = 'antigravity:gemini-3.8-flash-medium'
    expect(
      displayedAgentModel({
        system: 'hermes',
        tierModel: 'antigravity:gemini-3.8-flash-high',
        systemDefaultModel: hermesDefault
      })
    ).toBe(hermesDefault)
    expect(displayedAgentModel({ system: 'hermes', systemDefaultModel: hermesDefault })).toBe(
      hermesDefault
    )
    expect(
      displayedAgentModel({
        system: 'hermes',
        savedModel: 'saved-hermes',
        systemDefaultModel: hermesDefault
      })
    ).toBe('saved-hermes')
    expect(
      displayedAgentModel({
        system: 'grok',
        tierModel: 'grok-4.6',
        systemDefaultModel: 'grok-4.7'
      })
    ).toBe('grok-4.7')
  })
})

describe('a new Claude Agent without a chosen level', () => {
  const controls = new ClaudeNativeControls(() => {})
  const agent = {
    agent: 'claude',
    sessionId: 'new-agent-session',
    managedAgentId: 'new-agent'
  } as const

  it('runs Opus on medium and other models on high', async () => {
    await expect(
      controls.withRecordedModel({ ...agent, model: 'claude-opus-5-5' })
    ).resolves.toMatchObject({ effort: 'medium' })
    await expect(
      controls.withRecordedModel({ ...agent, model: 'claude-sonnet-5-5' })
    ).resolves.toMatchObject({ effort: 'high' })
  })

  it('keeps an explicit choice and leaves sessions outside an Agent alone', async () => {
    await expect(
      controls.withRecordedModel({ ...agent, model: 'claude-sonnet-5-5', effort: 'low' })
    ).resolves.toMatchObject({ effort: 'low' })
    const plain = await controls.withRecordedModel({
      agent: 'claude',
      sessionId: 'plain-session',
      model: 'claude-sonnet-5-5'
    })
    expect(plain.effort).toBeUndefined()
  })
})

describe('a new Codex Agent without a chosen level', () => {
  const controls = new CodexSessionControls({
    request: vi.fn(async () => ({})),
    resume: vi.fn(async () => ({})),
    facts: () => null,
    remember: () => {},
    busy: () => false,
    approvals: new NativeSessionApprovals(() => {})
  })

  it('runs on high', () => {
    expect(
      controls.turnOptions({
        agent: 'codex',
        sessionId: 'codex-session',
        managedAgentId: 'codex-agent'
      })
    ).toMatchObject({ effort: 'high' })
  })

  it('sends no level for a session outside an Agent', () => {
    expect(controls.turnOptions({ agent: 'codex', sessionId: 'plain' })).not.toHaveProperty(
      'effort'
    )
  })
})

describe('a Codex Agent keeps its thinking level across a restart', () => {
  const agent = {
    agent: 'codex' as const,
    sessionId: 'codex-session',
    managedAgentId: 'codex-agent'
  }
  const model = {
    model: 'gpt-6.1-sol',
    displayName: 'Sol',
    supportedReasoningEfforts: [
      { reasoningEffort: 'low' },
      { reasoningEffort: 'medium' },
      { reasoningEffort: 'high' }
    ]
  }

  function controls(settings: ManagedAgentModelSettings, threadEffort?: string) {
    const request = vi.fn(async (method: string) =>
      method === 'model/list' ? { data: [model] } : { goal: null }
    )
    return new CodexSessionControls({
      request,
      resume: vi.fn(async () => ({})),
      facts: () => null,
      remember: () => {},
      busy: () => false,
      effort: () => threadEffort,
      approvals: new NativeSessionApprovals(() => {}),
      modelSettings: settings
    })
  }

  function settingsFile(): ManagedAgentModelSettings {
    const settings = new ManagedAgentModelSettings()
    settings.persistTo(
      new ClaudePermissionModeStore(() => join(directory, 'claude-agent-settings.json'))
    )
    return settings
  }

  let directory: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'codex-agent-settings-'))
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  it('reads the saved choice back after controls are rebuilt and sends it', async () => {
    const first = controls(settingsFile())
    await first.set(agent, 'model', 'gpt-6.1-sol')
    await first.set(agent, 'effort', 'low')
    const restarted = controls(settingsFile(), 'medium')
    const shown = await restarted.read(agent)
    const effort = shown.options.find((option) => option.id === 'effort')
    expect(effort?.kind).toMatchObject({ type: 'select', currentValue: 'low' })
    expect(restarted.turnOptions(agent)).toMatchObject({ model: 'gpt-6.1-sol', effort: 'low' })
  })

  it('sends the level carried on this turn ahead of the saved choice and the rule', async () => {
    const settings = settingsFile()
    settings.setModel(agent, { model: 'gpt-6.1-sol', effort: 'high' })
    const live = controls(settings, 'medium')
    const carried = { ...agent, effort: 'low' }
    expect(live.turnOptions(carried)).toMatchObject({ model: 'gpt-6.1-sol', effort: 'low' })
    const shown = await live.read(carried)
    expect(shown.options.find((option) => option.id === 'effort')?.kind).toMatchObject({
      type: 'select',
      currentValue: 'low'
    })
    expect(live.turnOptions({ ...agent, model: 'existing-model', effort: 'low' })).toMatchObject({
      model: 'existing-model',
      effort: 'low'
    })
    expect(live.turnOptions(agent)).toMatchObject({ model: 'gpt-6.1-sol', effort: 'high' })
  })

  it('follows the rule when the Agent has not chosen a level', async () => {
    const restarted = controls(settingsFile(), 'medium')
    const shown = await restarted.read(agent)
    const effort = shown.options.find((option) => option.id === 'effort')
    expect(effort?.kind).toMatchObject({ type: 'select', currentValue: 'high' })
    expect(restarted.turnOptions(agent).effort).toBe('high')
  })

  it('drops the saved level when the model changes', async () => {
    const first = controls(settingsFile())
    await first.set(agent, 'model', 'gpt-6.1-sol')
    await first.set(agent, 'effort', 'low')
    await first.set(agent, 'model', 'gpt-6.1-sol')
    const restarted = controls(settingsFile(), 'medium')
    expect(restarted.turnOptions(agent).effort).toBe('high')
  })

  it('refuses a change while the Agent is busy', async () => {
    const settings = settingsFile()
    const request = vi.fn(async (method: string) =>
      method === 'model/list' ? { data: [model] } : { goal: null }
    )
    const busy = new CodexSessionControls({
      request,
      resume: vi.fn(async () => ({})),
      facts: () => null,
      remember: () => {},
      busy: () => true,
      approvals: new NativeSessionApprovals(() => {}),
      modelSettings: settings
    })
    await expect(busy.set(agent, 'effort', 'low')).rejects.toThrow('native_session_busy')
    expect(settingsFile().model(agent)).toEqual({})
  })
})
