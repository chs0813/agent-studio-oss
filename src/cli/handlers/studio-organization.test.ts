import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../runtime-client'
import { dispatch } from '../dispatch'
import { parseArgs, validateCommandAndFlags } from '../args'
import { COMMAND_SPECS } from '../specs'

afterEach(() => vi.restoreAllMocks())

describe('Studio organization CLI', () => {
  it('routes organization reads and explicit project role lookup through the shared RPC owner', async () => {
    const client = new RuntimeClient('/tmp/studio-org-cli-fixture', 1000, null, null)
    const call = vi.spyOn(client, 'call').mockResolvedValue({
      id: 'fixture',
      ok: true,
      result: { ok: true, directoryRevision: 8 },
      _meta: { runtimeId: 'fixture' }
    })
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    for (const args of [
      ['studio', 'organization', 'show', '--json'],
      ['studio', 'role', 'resolve', '--role-id', 'ops', '--project-id', 'p', '--json']
    ]) {
      const parsed = parseArgs(args)
      validateCommandAndFlags(COMMAND_SPECS, parsed)
      await dispatch(parsed.commandPath, { client, cwd: '/tmp', flags: parsed.flags, json: true })
    }
    expect(call.mock.calls).toEqual([
      ['studio.organization.read', {}],
      ['studio.organization.resolveRole', { roleId: 'ops', projectId: 'p' }]
    ])
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('fails missing roles and spoofed sender flags before sending an RPC', async () => {
    const client = new RuntimeClient('/tmp/studio-org-cli-fixture', 1000, null, null)
    const call = vi.spyOn(client, 'call')
    await expect(
      dispatch(['studio', 'role', 'resolve'], { client, cwd: '/tmp', flags: new Map(), json: true })
    ).rejects.toThrow('role-id')
    expect(() =>
      validateCommandAndFlags(
        COMMAND_SPECS,
        parseArgs(['studio', 'organization', 'show', '--agent-id', 'other'])
      )
    ).toThrow('agent-id')
    expect(call).not.toHaveBeenCalled()
  })
})
