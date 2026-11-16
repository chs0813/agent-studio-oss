import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeClient } from '../runtime-client'
import { dispatch } from '../dispatch'
import { parseArgs, validateCommandAndFlags } from '../args'
import { COMMAND_SPECS } from '../specs'

afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

async function run(client: RuntimeClient, cwd: string, args: string[]) {
  const parsed = parseArgs(args)
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  await dispatch(parsed.commandPath, { client, cwd, flags: parsed.flags, json: true })
}

function reply(result: unknown) {
  return { id: 'fixture', ok: true as const, result, _meta: { runtimeId: 'fixture' } }
}

describe('factory CLI', () => {
  it('sends the input file fields and the cwd workspace through factory.call', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'factory-cli-'))
    writeFileSync(join(cwd, 'chart.json'), JSON.stringify({ outputPath: 'outputs/c.png' }))
    const client = new RuntimeClient('/tmp/factory-cli-fixture', 1000, null, null)
    const call = vi
      .spyOn(client, 'call')
      .mockResolvedValue(reply({ ok: true, value: { module: 'easel.content', value: { n: 1 } } }))
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await run(client, cwd, [
      'factory',
      'call',
      '--operation',
      'charts.render',
      '--input',
      'chart.json'
    ])
    await run(client, cwd, ['factory', 'operations', '--prefix', 'video.', '--json'])
    expect(call.mock.calls).toEqual([
      [
        'factory.call',
        {
          workspace: `path:${cwd}`,
          request: { outputPath: 'outputs/c.png', operation: 'charts.render' }
        }
      ],
      ['factory.operations', { prefix: 'video.' }]
    ])
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      module: 'easel.content',
      value: { n: 1 }
    })
    expect(process.exitCode).toBeUndefined()
  })

  it('keeps explicit selectors, flags failed outcomes and rejects mismatched input', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'factory-cli-'))
    writeFileSync(join(cwd, 'other.json'), JSON.stringify({ operation: 'tts.run' }))
    const client = new RuntimeClient('/tmp/factory-cli-fixture', 1000, null, null)
    const call = vi
      .spyOn(client, 'call')
      .mockResolvedValue(reply({ ok: false, code: 'failed', error: 'x' }))
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await run(client, cwd, [
      'factory',
      'call',
      '--operation',
      'profiles.list',
      '--workspace',
      'id:wt-1'
    ])
    expect(call).toHaveBeenLastCalledWith('factory.call', {
      workspace: 'id:wt-1',
      request: { operation: 'profiles.list' }
    })
    expect(process.exitCode).toBe(1)
    await expect(
      run(client, cwd, ['factory', 'call', '--operation', 'asr.run', '--input', 'other.json'])
    ).rejects.toThrow('different operation')
    await expect(
      run(client, cwd, ['factory', 'call', '--operation', 'asr.run', '--input', 'missing.json'])
    ).rejects.toThrow('readable JSON file')
    await run(client, cwd, ['factory', 'call', '--input', 'other.json'])
    expect(call).toHaveBeenLastCalledWith('factory.call', {
      workspace: `path:${cwd}`,
      request: { operation: 'tts.run' }
    })
    await expect(run(client, cwd, ['factory', 'call'])).rejects.toThrow('--operation or an --input')
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('reads and installs the managed Python runtime through the runtime owner', async () => {
    const client = new RuntimeClient('/tmp/factory-cli-fixture', 1000, null, null)
    const call = vi.spyOn(client, 'call').mockResolvedValue(reply({ state: 'ready' }))
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await run(client, '/tmp', ['factory', 'runtime', 'status', '--json'])
    await run(client, '/tmp', ['factory', 'runtime', 'install', '--json'])
    expect(call.mock.calls).toEqual([
      ['factory.runtime.status', null],
      ['factory.runtime.install', null]
    ])
  })
})
