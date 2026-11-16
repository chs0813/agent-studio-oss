import { describe, expect, it, vi } from 'vitest'
import { createEaselAiVideoRuntimeEnvironment } from './easel-ai-video-runtime-environment'

describe('direct AI video host configuration', () => {
  it.each([undefined, 'auto', 'openai-compatible'])(
    'uses shared Auto only when no provider contract is configured (%s)',
    async (provider) => {
      const readGatewayToken = vi.fn(async () => 'fixture-gateway')
      const resolve = createEaselAiVideoRuntimeEnvironment({
        readSetting: () => '',
        readSecret: () => '',
        environment: {},
        readGatewayToken,
        readVaultKey: async () => ''
      })
      expect(await resolve({ operation: 'aivideo.generate', provider })).toEqual({
        VIDEO_PROVIDER: 'openai-compatible',
        VIDEO_MODEL: 'auto',
        VIDEO_BASE_URL: 'http://127.0.0.1:18788/v1',
        VIDEO_API_KEY: 'fixture-gateway'
      })
      expect(readGatewayToken).toHaveBeenCalledOnce()
    }
  )

  it('uses the canonical MiniMax endpoint and video model, never the text model', async () => {
    const readVaultKey = vi.fn(async (name: string) => {
      if (name === 'MINIMAX_API_KEY') {
        return 'minimax-fixture-key'
      }
      if (name === 'MINIMAX_BASE_URL') {
        return 'https://api.minimax.chat'
      }
      return ''
    })
    const resolve = createEaselAiVideoRuntimeEnvironment({
      readSetting: () => '',
      readSecret: () => '',
      environment: {},
      readVaultKey
    })
    expect(await resolve({ operation: 'aivideo.generate', provider: 'minimax' })).toEqual({
      VIDEO_PROVIDER: 'minimax',
      MINIMAX_BASE_URL: 'https://api.minimax.chat',
      MINIMAX_API_KEY: 'minimax-fixture-key'
    })
    expect(readVaultKey).not.toHaveBeenCalledWith('MINIMAX_MODEL')
    expect(readVaultKey).not.toHaveBeenCalledWith('AGNES_API_KEY')
  })
  it('reads only the selected canonical provider key and never Gateway credentials', async () => {
    const readVaultKey = vi.fn().mockResolvedValue('private-fixture-key')
    const resolve = createEaselAiVideoRuntimeEnvironment({
      readSetting: (name) => (name === 'AGNES_MODEL' ? 'agnes-video-2.5-flash' : ''),
      readSecret: () => '',
      environment: {},
      readVaultKey
    })
    expect(
      await resolve({ operation: 'aivideo.generate', provider: 'agnes', mode: 'check' })
    ).toEqual({
      VIDEO_PROVIDER: 'agnes',
      AGNES_MODEL: 'agnes-video-2.5-flash',
      AGNES_API_KEY: 'private-fixture-key'
    })
    expect(readVaultKey.mock.calls).toEqual([['AGNES_API_KEY']])
  })

  it('preserves explicit existing service configuration', async () => {
    const readVaultKey = vi.fn()
    const resolve = createEaselAiVideoRuntimeEnvironment({
      readSetting: (name) => (name === 'AGNES_BASE_URL' ? 'https://apihub.agnes-ai.com/v1' : ''),
      readSecret: () => 'configured-fixture-key',
      environment: {},
      readVaultKey
    })
    expect(await resolve({ operation: 'aivideo.generate', provider: 'agnes' })).toEqual({
      VIDEO_PROVIDER: 'agnes',
      AGNES_BASE_URL: 'https://apihub.agnes-ai.com/v1',
      AGNES_API_KEY: 'configured-fixture-key'
    })
    expect(readVaultKey).not.toHaveBeenCalled()
  })

  it('does not read any key for another operation or unknown provider', async () => {
    const readVaultKey = vi.fn()
    const resolve = createEaselAiVideoRuntimeEnvironment({
      readSetting: () => '',
      readSecret: () => '',
      environment: {},
      readVaultKey
    })
    expect(await resolve({ operation: 'image.generate', provider: 'agnes' })).toEqual({})
    expect(await resolve({ operation: 'aivideo.generate', provider: '../secrets' })).toEqual({})
    expect(readVaultKey).not.toHaveBeenCalled()
  })

  it('rejects catalogue placeholders as usable credentials', async () => {
    const resolve = createEaselAiVideoRuntimeEnvironment({
      readSetting: () => '',
      readSecret: () => 'YOUR_API_KEY',
      environment: {},
      placeholder: /^YOUR_/,
      readVaultKey: async () => ''
    })
    expect(await resolve({ operation: 'aivideo.generate', provider: 'agnes' })).toEqual({
      VIDEO_PROVIDER: 'agnes'
    })
  })
})
