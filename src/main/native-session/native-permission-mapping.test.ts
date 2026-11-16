import { CodexSessionControls } from './codex-session-controls'
import { NativeSessionApprovals } from './native-session-approvals'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { HermesSessionControls } from './hermes-session-controls'
import { ClaudeNativeControls } from './claude-native-controls'
import { GROK_PERMISSION_MODES } from './grok-acp-support'

const binding = { agent: 'hermes', sessionId: 'existing' } as const
function hermesFixture(busy = false) {
  let policy = 'manual'
  let bypass = false
  const call = vi.fn(
    async (
      _binding: unknown,
      method: string,
      params?: Record<string, unknown>
    ): Promise<unknown> => {
      if (method === 'model.options') {
        return { providers: [] }
      }
      if (method === 'approval.pending') {
        return { approvals: [] }
      }
      if (method === 'commands.catalog') {
        return { pairs: [] }
      }
      if (method === 'config.set' && params?.key === 'approvals.mode') {
        policy = String(params.value)
      }
      if (method === 'config.set' && params?.key === 'yolo') {
        bypass = params.value === 'on'
        return { value: bypass ? '1' : '0' }
      }
      return { value: params?.key === 'approvals.mode' ? policy : 'medium' }
    }
  )
  const controls = new HermesSessionControls({
    call,
    busy: () => busy,
    yolo: () => bypass || policy === 'off',
    send: vi.fn(),
    changed: vi.fn()
  })
  return { controls, call }
}

describe('native permission mapping', () => {
  it('switches Hermes profile approval mode during a live turn without restarting the owner', async () => {
    const { controls, call } = hermesFixture(true)
    const result = await controls.set(binding, 'permissionMode', 'smart')
    expect(result.options.find((option) => option.id === 'permissionMode')?.kind).toMatchObject({
      currentValue: 'smart'
    })
    expect(call).toHaveBeenCalledWith(binding, 'config.set', {
      key: 'approvals.mode',
      value: 'smart',
      scope: 'global'
    })
    await expect(controls.set(binding, 'effort', 'high')).rejects.toThrow('native_session_busy')
  })
  it('maps every Hermes policy, uses its native profile scope and reads the effective policy back', async () => {
    const { controls, call } = hermesFixture()
    const initial = (await controls.read(binding)).options.find(
      (option) => option.id === 'permissionMode'
    )
    expect(initial).toMatchObject({
      valueSource: 'reported',
      kind: {
        currentValue: 'manual',
        choices: ['manual', 'smart', 'off'].map((value) => ({ value, label: value }))
      }
    })
    for (const value of ['smart', 'off', 'manual']) {
      const snapshot = await controls.set(binding, 'permissionMode', value)
      expect(call).toHaveBeenCalledWith(binding, 'config.set', {
        key: 'approvals.mode',
        value,
        scope: 'global'
      })
      expect(snapshot.options.find((option) => option.id === 'permissionMode')?.kind).toMatchObject(
        { currentValue: value }
      )
    }
    await expect(controls.set(binding, 'permissionMode', 'inherit')).rejects.toThrow('unsupported')
  })

  it('switches Hermes session bypass without rewriting the profile and preserves the native effective state', async () => {
    const { controls, call } = hermesFixture()
    const enabled = await controls.set(binding, 'permissionBypass', true)
    expect(call).toHaveBeenCalledWith(binding, 'config.set', {
      key: 'yolo',
      value: 'on',
      scope: 'session'
    })
    expect(enabled.options.find((option) => option.id === 'permissionBypass')?.kind).toMatchObject({
      currentValue: true
    })
    await controls.set(binding, 'permissionMode', 'off')
    const disabled = await controls.set(binding, 'permissionBypass', false)
    // The native effective flag stays on while the profile policy disables approvals.
    expect(disabled.options.find((option) => option.id === 'permissionBypass')?.kind).toMatchObject(
      { currentValue: true }
    )
    expect(disabled.options.find((option) => option.id === 'permissionMode')?.kind).toMatchObject({
      currentValue: 'off'
    })
  })

  it('does not claim a Hermes policy write succeeded if the original API rejects it', async () => {
    const { controls, call } = hermesFixture()
    const original = call.getMockImplementation()!
    call.mockImplementation(async (owner, method, params) =>
      method === 'config.set' ? { error: 'native policy denied' } : original(owner, method, params)
    )
    await expect(controls.set(binding, 'permissionMode', 'smart')).rejects.toThrow(
      'native policy denied'
    )
  })

  it('confirms Claude permissions only from the matching native session and resets confirmation after selection', () => {
    const controls = new ClaudeNativeControls(vi.fn())
    const claude = { agent: 'claude', sessionId: 'existing' } as const
    const child = { stdin: new PassThrough() }
    expect(controls.read(claude).options[0]?.valueSource).toBe('dispatched')
    controls.set(claude, 'permissionMode', 'default')
    controls.frame(claude, child, {
      type: 'system',
      subtype: 'init',
      session_id: 'other',
      permissionMode: 'auto'
    })
    expect(controls.read(claude).options[0]?.valueSource).toBe('dispatched')
    controls.frame(claude, child, {
      type: 'system',
      subtype: 'init',
      session_id: 'existing',
      permissionMode: 'manual'
    })
    expect(controls.read(claude).options[0]).toMatchObject({
      valueSource: 'reported',
      kind: { currentValue: 'manual' }
    })
    controls.set(claude, 'permissionMode', 'plan')
    expect(controls.read(claude).options[0]).toMatchObject({
      valueSource: 'dispatched',
      kind: { currentValue: 'plan' }
    })
    expect(() => controls.set(claude, 'permissionMode', 'inherit')).toThrow('unsupported')
    expect(GROK_PERMISSION_MODES).toEqual([
      'default',
      'acceptEdits',
      'auto',
      'dontAsk',
      'bypassPermissions',
      'plan'
    ])
  })
})

it('maps Codex custom approval categories to native resume and turn policies', async () => {
  const request = vi.fn(
    async (method: string, _params: Record<string, unknown>): Promise<unknown> =>
      method === 'model/list'
        ? {
            data: [
              {
                id: 'fixture-model',
                model: 'fixture-model',
                displayName: 'Fixture',
                isDefault: true
              }
            ]
          }
        : {}
  )
  const controls = new CodexSessionControls({
    request,
    resume: async () => ({}),
    facts: () => null,
    remember: vi.fn(),
    busy: () => false,
    approvals: new NativeSessionApprovals(vi.fn())
  })
  const codex = { agent: 'codex', sessionId: 'same-thread' } as const
  const custom = await controls.set(codex, 'approvalPolicy', 'granular')
  expect(custom.options.find((option) => option.id === 'approvalPolicy')?.valueSource).toBe(
    'dispatched'
  )
  expect(custom.options.filter((option) => option.id.startsWith('approval.'))).toHaveLength(5)
  await controls.set(codex, 'approval.mcp_elicitations', false)
  expect(request).not.toHaveBeenCalledWith('thread/resume', expect.anything())
  expect(controls.turnOptions(codex)).toMatchObject({
    approvalPolicy: {
      granular: {
        sandbox_approval: true,
        rules: true,
        mcp_elicitations: false,
        request_permissions: true,
        skill_approval: true
      }
    }
  })
  expect(controls.turnOptions(codex)).toMatchObject({
    approvalPolicy: { granular: { mcp_elicitations: false } }
  })
  const normal = await controls.set(codex, 'approvalPolicy', 'on-request')
  expect(normal.options.filter((option) => option.id.startsWith('approval.'))).toHaveLength(0)
})
