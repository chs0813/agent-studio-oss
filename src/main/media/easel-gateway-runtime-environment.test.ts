import type * as FsPromises from 'node:fs/promises'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createEaselAudioRuntimeEnvironment,
  readEaselGatewayToken
} from './easel-gateway-runtime-environment'

const vaultRead = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) =>
      String(args[0]).endsWith('/.config/agent-secrets/providers.env')
        ? vaultRead(...args)
        : actual.readFile(...args)
  }
})

beforeEach(() => {
  vaultRead.mockReset()
})

describe('shared audio host configuration', () => {
  const input = () => ({
    readSetting: () => '',
    readSecret: () => '',
    environment: {},
    readGatewayToken: vi.fn(async () => 'fixture-gateway')
  })

  it.each([
    { operation: 'tts.run', mode: 'speak' },
    { operation: 'voice.clone', mode: 'clone', provider: 'openai-compatible' },
    { operation: 'music.run', mode: 'generate', provider: 'agent-gateway' }
  ])('projects Auto to $operation through the original transport owner', async (request) => {
    const host = input()
    const value = await createEaselAudioRuntimeEnvironment(host)(request)
    const prefix = request.operation === 'music.run' ? 'MUSIC' : 'VOICE'
    expect(value[`${prefix}_MODEL`]).toBe('auto')
    expect(value[`${prefix}_BASE_URL`]).toBe('http://127.0.0.1:18788/v1')
    expect(value[`${prefix}_API_KEY`]).toBe('fixture-gateway')
    expect(host.readGatewayToken).toHaveBeenCalledOnce()
  })

  it.each([
    { operation: 'asr.run' },
    { operation: 'script.run' },
    { operation: 'voice.clone', provider: 'minimax' },
    { operation: 'music.run', provider: 'minimax' },
    { operation: 'tts.run', parameters: { engine: 'edge' } },
    { operation: 'tts.run', parameters: { voice: 'zh-CN-YunxiNeural' } }
  ])('preserves direct/local selection for $operation', async (request) => {
    const host = input()
    expect(await createEaselAudioRuntimeEnvironment(host)(request)).toEqual({})
    expect(host.readGatewayToken).not.toHaveBeenCalled()
  })

  it('does not mix a partial direct speech contract with the Gateway token', async () => {
    const host = input()
    const resolve = createEaselAudioRuntimeEnvironment({
      ...host,
      readSetting: (name) => (name === 'VOICE_BASE_URL' ? 'https://direct.test/v1' : '')
    })
    expect(await resolve({ operation: 'tts.run' })).toEqual({
      VOICE_BASE_URL: 'https://direct.test/v1'
    })
    expect(host.readGatewayToken).not.toHaveBeenCalled()
  })

  it('rejects a non-loopback destination for the reused Gateway credential', async () => {
    const resolve = createEaselAudioRuntimeEnvironment({
      ...input(),
      environment: { ORCA_EASEL_GATEWAY_BASE_URL: 'https://external.test/v1' }
    })
    await expect(resolve({ operation: 'tts.run' })).rejects.toThrow('loopback')
  })
})

describe('existing Gateway vault reader', () => {
  it('reads a quoted export without executing shell text', async () => {
    vaultRead.mockResolvedValue(
      'OTHER_KEY=ignored\nexport AGENT_GATEWAY_CLIENT_TOKEN="fixture-gateway"\n'
    )
    expect(await readEaselGatewayToken()).toBe('fixture-gateway')
    expect(vaultRead.mock.calls[0]?.[0]).toMatch(/agent-secrets[/\\]providers\.env$/)
  })
  it('leaves an absent or missing vault token unconfigured', async () => {
    vaultRead.mockResolvedValue('OTHER_KEY=ignored\n')
    expect(await readEaselGatewayToken()).toBe('')
    vaultRead.mockImplementation(() => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    expect(await readEaselGatewayToken()).toBe('')
    expect(
      await createEaselAudioRuntimeEnvironment({
        readSetting: () => '',
        readSecret: () => '',
        environment: {}
      })({ operation: 'tts.run' })
    ).toEqual({})
  })
  it('reports a vault read failure rather than replacing credentials', async () => {
    vaultRead.mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' })
    })
    await expect(readEaselGatewayToken()).rejects.toThrow('could not be read')
  })
})
