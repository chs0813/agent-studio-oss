import { afterEach, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { patchOpenClawGatewayPermission } from './openclaw-gateway-session-model'
import {
  setOpenClawGatewayPermission,
  withOpenClawGatewayPermissions
} from './openclaw-gateway-permissions'

vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))
vi.mock('./openclaw-gateway-session-model', () => ({
  openClawGatewayEnv: () => ({}),
  patchOpenClawGatewayPermission: vi.fn()
}))
afterEach(() => vi.resetAllMocks())
const binding = { agent: 'openclaw', sessionId: 'agent:main:owned', cwd: '/fixture' } as const
const options = { command: 'openclaw-test' }

it('maps the exact native session permissions despite unrelated rows having newer values', async () => {
  vi.mocked(runProcess).mockResolvedValue({
    code: 0,
    stdout: JSON.stringify({
      sessions: [
        { key: 'other', permissionMode: 'future' },
        {
          key: binding.sessionId,
          permissionMode: 'guarded',
          model: 'agent-gateway-auto',
          modelProvider: 'agentgateway',
          modelOverrideSource: null
        }
      ]
    }),
    stderr: '',
    signal: null,
    timedOut: false
  })
  const value = await withOpenClawGatewayPermissions(
    { options: [], commands: [], approvals: [] },
    binding,
    options
  )
  expect(value.options[0]?.kind).toMatchObject({
    currentValue: 'guarded',
    choices: [
      { value: 'read-only' },
      { value: 'guarded' },
      { value: 'workspace' },
      { value: 'full' }
    ]
  })
  expect(value.reportedModel).toEqual({
    id: 'agentgateway/agent-gateway-auto',
    source: 'session-configuration'
  })
  await setOpenClawGatewayPermission(binding, 'workspace', options, false)
  expect(patchOpenClawGatewayPermission).toHaveBeenCalledWith(
    expect.objectContaining({ sessionKey: binding.sessionId }),
    'workspace'
  )
})

it('keeps an exact same-session override ahead of unrelated rows and host defaults', async () => {
  vi.mocked(runProcess).mockResolvedValue({
    code: 0,
    stdout: JSON.stringify({
      defaults: { model: 'host-default', modelProvider: 'host' },
      sessions: [
        {
          key: 'other',
          model: 'wrong',
          modelProvider: 'other',
          modelOverrideSource: 'session'
        },
        {
          key: binding.sessionId,
          model: 'selected-model',
          modelProvider: 'selected-provider',
          modelOverrideSource: 'session'
        }
      ]
    }),
    stderr: '',
    signal: null,
    timedOut: false
  })

  const value = await withOpenClawGatewayPermissions(
    { options: [], commands: [], approvals: [] },
    binding,
    options
  )
  expect(value.reportedModel?.id).toBe('selected-provider/selected-model')
})

it.each([
  {
    model: 'anthropic/claude-sonnet-4-5',
    provider: 'openrouter',
    expected: 'openrouter/anthropic/claude-sonnet-4-5'
  },
  {
    model: 'openrouter/anthropic/claude-sonnet-4-5',
    provider: 'openrouter',
    expected: 'openrouter/anthropic/claude-sonnet-4-5'
  }
])('preserves a provider-qualified child model id from the exact session ($model)', async (row) => {
  vi.mocked(runProcess).mockResolvedValue({
    code: 0,
    stdout: JSON.stringify({
      sessions: [
        {
          key: binding.sessionId,
          model: row.model,
          modelProvider: row.provider,
          modelOverrideSource: 'session'
        }
      ]
    }),
    stderr: '',
    signal: null,
    timedOut: false
  })

  const value = await withOpenClawGatewayPermissions(
    { options: [], commands: [], approvals: [] },
    binding,
    options
  )
  expect(value.reportedModel?.id).toBe(row.expected)
})

it.each([
  { label: 'missing exact SID', sessions: [{ key: 'other' }] },
  {
    label: 'missing override authority',
    sessions: [{ key: binding.sessionId, model: 'model', modelProvider: 'provider' }]
  },
  {
    label: 'missing model provider',
    sessions: [
      {
        key: binding.sessionId,
        model: 'other/model',
        modelOverrideSource: null
      }
    ]
  }
])('leaves the model unknown for $label', async ({ sessions: rows }) => {
  vi.mocked(runProcess).mockResolvedValue({
    code: 0,
    stdout: JSON.stringify({ sessions: rows }),
    stderr: '',
    signal: null,
    timedOut: false
  })
  const value = await withOpenClawGatewayPermissions(
    { options: [], commands: [], approvals: [] },
    binding,
    options
  )
  expect(value.reportedModel).toBeUndefined()
})

it.each([
  { code: 1, stdout: '' },
  { code: 0, stdout: '{not-json' }
])('leaves the model unknown when the same-session report cannot be read (%j)', async (result) => {
  vi.mocked(runProcess).mockResolvedValue({
    ...result,
    stderr: '',
    signal: null,
    timedOut: false
  })
  const value = await withOpenClawGatewayPermissions(
    { options: [], commands: [], approvals: [] },
    binding,
    options
  )
  expect(value.reportedModel).toBeUndefined()
})

it('clears a previously reported model when the next gateway process cannot start', async () => {
  const snapshot = { options: [], commands: [], approvals: [] }
  vi.mocked(runProcess).mockResolvedValueOnce({
    code: 0,
    stdout: JSON.stringify({
      sessions: [
        {
          key: binding.sessionId,
          model: 'model',
          modelProvider: 'provider',
          modelOverrideSource: null
        }
      ]
    }),
    stderr: '',
    signal: null,
    timedOut: false
  })
  const reported = await withOpenClawGatewayPermissions(snapshot, binding, options)
  expect(reported.reportedModel?.id).toBe('provider/model')

  vi.mocked(runProcess).mockRejectedValueOnce(new Error('spawn openclaw ENOENT'))

  const refreshed = await withOpenClawGatewayPermissions(snapshot, binding, options)
  expect(refreshed).toBe(snapshot)
  expect(refreshed.reportedModel).toBeUndefined()
})

it('rejects busy or unknown selections before changing native configuration', async () => {
  await expect(setOpenClawGatewayPermission(binding, 'full', options, true)).rejects.toThrow('busy')
  await expect(
    setOpenClawGatewayPermission(binding, 'follow-system', options, false)
  ).rejects.toThrow('unsupported')
  expect(patchOpenClawGatewayPermission).not.toHaveBeenCalled()
})
