import { describe, expect, it } from 'vitest'
import { createEaselImageRuntimeEnvironment } from './easel-image-runtime-environment'

describe('Easel image configuration ownership', () => {
  function resolver(
    settings: Record<string, string> = {},
    environment: Record<string, string> = {}
  ) {
    return createEaselImageRuntimeEnvironment({
      readSetting: (key) => settings[key] ?? '',
      readSecret: (key) => settings[key] ?? '',
      readGatewayToken: async () => 'gateway-test-token',
      environment
    })
  }
  it('projects explicit host configuration without accepting model-provided credentials', async () => {
    const get = resolver({
      IMG_BASE_URL: 'https://provider.test/v1',
      IMG_MODEL: 'image',
      IMG_API_KEY: 'secret'
    })
    expect(await get({ operation: 'image.generate', apiKey: 'attacker' })).toEqual({
      IMG_BASE_URL: 'https://provider.test/v1',
      IMG_MODEL: 'image',
      IMG_API_KEY: 'secret'
    })
  })
  it('does not mix a partially configured provider with Gateway credentials', async () => {
    expect(await resolver({ IMG_MODEL: 'partial' })({ operation: 'image.generate' })).toEqual({
      IMG_MODEL: 'partial'
    })
  })
  it('uses the existing Gateway credential only for the loopback Gateway', async () => {
    const result = await resolver()({ operation: 'image.generate' })
    expect(result).toMatchObject({
      IMG_BASE_URL: 'http://127.0.0.1:18788/v1',
      IMG_MODEL: 'auto'
    })
    await expect(
      resolver(
        {},
        { ORCA_EASEL_GATEWAY_BASE_URL: 'https://other.test/v1' }
      )({ operation: 'image.generate' })
    ).rejects.toThrow('loopback')
  })
  it('resolves the original provider aliases and ignores configured placeholders', async () => {
    const aliased = resolver({
      OPENAI_API_BASE: 'https://provider.test/v1',
      OPENAI_IMAGE_MODEL: 'native',
      API_KEY: 'test'
    })
    expect(await aliased({ operation: 'image.generate' })).toEqual({
      IMG_BASE_URL: 'https://provider.test/v1',
      IMG_MODEL: 'native',
      IMG_API_KEY: 'test'
    })
    const read = createEaselImageRuntimeEnvironment({
      readSetting: () => '',
      readSecret: () => 'YOUR_API_KEY',
      environment: {},
      placeholder: /your[-_]?api[-_]?key/i,
      readGatewayToken: async () => 'gateway'
    })
    expect(await read({ operation: 'image.generate' })).toMatchObject({
      IMG_API_KEY: 'gateway',
      IMG_MODEL: 'auto'
    })
  })
  it('does not read or project credentials for unrelated operations', async () => {
    expect(await resolver()({ operation: 'script.run' })).toEqual({})
  })
})
