import { CodexSessionControls } from './codex-session-controls'
import { NativeSessionApprovals } from './native-session-approvals'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { ClaudeNativeControls } from './claude-native-controls'
import { GROK_PERMISSION_MODES } from './grok-acp-support'

describe('native permission mapping', () => {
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
