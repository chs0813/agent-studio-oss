import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClient, RuntimeRpcFailureError } from '../runtime-client'
import { dispatch } from '../dispatch'
import { parseArgs, validateCommandAndFlags } from '../args'
import { COMMAND_SPECS } from '../specs'
import { orchestrationMutationRecoveryError } from '../orchestration-mutation-recovery'
import { RuntimeClientError } from '../runtime/types'

afterEach(() => vi.restoreAllMocks())

function fixture() {
  const client = new RuntimeClient('/tmp/studio-rpc-cli-fixture', 1000, null, null)
  const reply = {
    id: 'original-request',
    ok: true as const,
    result: { ok: true, directoryRevision: 8 },
    _meta: { runtimeId: 'original-owner' }
  }
  const call = vi.spyOn(client, 'call').mockResolvedValue(reply)
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const invoke = (args: string[]) => {
    const parsed = parseArgs(['rpc', 'call', ...args])
    validateCommandAndFlags(COMMAND_SPECS, parsed)
    return dispatch(parsed.commandPath, {
      client,
      cwd: '/tmp',
      flags: parsed.flags,
      json: true
    })
  }
  return { call, log, reply, invoke }
}

describe('registered runtime RPC CLI', () => {
  it('reuses the original request identity from the generated recovery command', async () => {
    const f = fixture()
    const requestId = 'd6b4de95-5ae8-4ad2-bab1-a12f8a9a5e8f'
    const params = { task: 'original-task' }
    const originalArgs = [
      'rpc',
      'call',
      '--method',
      'orchestration.workerStart',
      '--params',
      JSON.stringify(params)
    ]
    const recovered = orchestrationMutationRecoveryError(
      new RuntimeClientError('runtime_timeout', 'Response lost', {
        orchestrationRequestId: requestId,
        originalCommand: ['orca', ...originalArgs]
      })
    )
    if (!(recovered instanceof RuntimeClientError)) {
      throw new Error('Expected the original recovery error')
    }
    const data = recovered.data
    const recovery =
      data && typeof data === 'object' && 'recovery' in data ? data.recovery : undefined
    if (
      !recovery ||
      typeof recovery !== 'object' ||
      !('retryCommand' in recovery) ||
      !Array.isArray(recovery.retryCommand)
    ) {
      throw new Error('Expected the original retry command')
    }
    const args = recovery.retryCommand
      .filter((value): value is string => typeof value === 'string')
      .slice(3)
    await f.invoke(args)
    expect(f.call).toHaveBeenCalledExactlyOnceWith('orchestration.workerStart', params, {
      orchestrationRequestId: requestId
    })
  })

  it('uses the original client and returns the complete original response envelope', async () => {
    const f = fixture()
    const params = {
      name: '中文',
      literal: '`pwd` $(touch /tmp/never-execute)',
      values: [false, null, { path: 'C:\\workspace\\项目' }]
    }
    await f.invoke(['--method', 'studio.organization.read', '--params', JSON.stringify(params)])
    expect(f.call.mock.calls).toEqual([['studio.organization.read', params]])
    expect(JSON.parse(f.log.mock.calls[0][0])).toEqual(f.reply)
  })

  it.each(['null', '{}', 'false', '0', '[]'])(
    'preserves the explicit JSON value %s',
    async (text) => {
      const f = fixture()
      await f.invoke(['--method', 'studio.health', '--params', text])
      expect(f.call).toHaveBeenCalledExactlyOnceWith('studio.health', JSON.parse(text))
    }
  )

  it.each([
    { args: ['--method', 'studio.health'] },
    { args: ['--params', '{}'] },
    { args: ['--method', 'studio.health', '--params'] },
    { args: ['--method', 'studio.health', '--params', '{"secret":"not-for-error"'] },
    { args: ['--method', 'studio.health', '--params', '{}', '--agent-id', 'another-agent'] },
    { args: ['--method', 'studio.health', '--params', '{}', '--retry-request'] },
    { args: ['--method', 'studio.health', '--params', '{}', '--retry-request', 'not-a-request-id'] }
  ])('rejects incomplete or invalid inputs before the owner call: $args', async ({ args }) => {
    const f = fixture()
    await expect(async () => f.invoke(args)).rejects.toThrow()
    expect(f.call).not.toHaveBeenCalled()
  })

  it('retains the original server refusal without retrying or claiming success', async () => {
    const f = fixture()
    const refusal = new RuntimeRpcFailureError({
      id: 'original-request',
      ok: false,
      error: { code: 'method_not_found', message: 'Not registered by this owner' },
      _meta: { runtimeId: 'original-owner' }
    })
    f.call.mockRejectedValue(refusal)
    await expect(f.invoke(['--method', 'studio.futureMissing', '--params', '{}'])).rejects.toBe(
      refusal
    )
    expect(f.call).toHaveBeenCalledTimes(1)
    expect(f.log).not.toHaveBeenCalled()
  })
})
