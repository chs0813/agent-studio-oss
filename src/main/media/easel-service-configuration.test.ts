import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEaselServiceConfiguration } from './easel-service-configuration'
import { PluginSecretsStore } from '../plugins/plugin-secrets-store'
import { PluginKvStore, pluginDataDir } from '../plugins/plugin-storage-store'
import {
  easelServiceConfigurationSchema,
  type EaselServiceConfiguration
} from '../../shared/media/easel-service-configuration'
import type { PluginHostServices } from '../plugins/plugin-host-methods'

const crypto = vi.hoisted(() => ({ available: true }))
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => crypto.available,
    encryptString: (value: string) =>
      Buffer.from([...Buffer.from(value)].map((byte) => byte ^ 0x55)),
    decryptString: (value: Buffer) => Buffer.from([...value].map((byte) => byte ^ 0x55)).toString()
  }
}))
const bundle = resolve('resources/plugins/launch/agent-studio.easel')
const service = createEaselServiceConfiguration(bundle)
let directory = ''
let stores: Pick<PluginHostServices, 'settings' | 'secrets'>
const id = 'agent-studio.easel'
const token = 'fixtureMediaCredential20261005'
beforeEach(async () => {
  crypto.available = true
  directory = await mkdtemp(join(tmpdir(), 'easel-config-'))
  stores = {
    secrets: {
      get: (plugin, key) => new PluginSecretsStore(directory, plugin).get(key),
      set: (plugin, key, value) => new PluginSecretsStore(directory, plugin).set(key, value),
      delete: (plugin, key) => new PluginSecretsStore(directory, plugin).delete(key)
    },
    settings: {
      getAll: (plugin) => new PluginKvStore(directory, plugin, 'settings.json').getAll(),
      set: (plugin, key, value) =>
        new PluginKvStore(directory, plugin, 'settings.json').set(key, value)
    }
  }
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})
const status = (config: EaselServiceConfiguration) =>
  Object.fromEntries(config.groups.map((group) => [group.skill, group.configured]))
function originalStatus(env: Record<string, string>): unknown {
  const result = spawnSync(
    process.platform === 'win32' ? 'python' : 'python3',
    [
      '-S',
      '-c',
      `import sys,json\nsys.path.insert(0,${JSON.stringify(join(bundle, 'modules/vendor'))})\nfrom service_predicates import SKILL_API_REQUIREMENTS,_skill_api_configured\nenv=json.load(sys.stdin)\nprint(json.dumps({name:_skill_api_configured(name,env) for name in SKILL_API_REQUIREMENTS}))`
    ],
    {
      input: JSON.stringify(env),
      encoding: 'utf8',
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
    }
  )
  expect(result.status, result.stderr).toBe(0)
  return JSON.parse(result.stdout)
}
describe('Easel original service configuration and existing stores', () => {
  it('matches original provider/optional-key rules with no credentials', async () => {
    const result = await service.read(id, stores)
    expect(result.groups).toHaveLength(8)
    expect(status(result)).toEqual(originalStatus({}))
    expect(result.connectionStatus).toBe('not_checked')
  })
  it('persists a secret through the existing encrypted vault and never returns it', async () => {
    const result = await service.update(id, stores, { env: 'IMG_API_KEY', value: token }, true)
    expect(status(result)).toEqual(originalStatus({ IMG_API_KEY: token }))
    expect(JSON.stringify(result)).not.toContain(token)
    const vault = await readFile(join(pluginDataDir(directory, id), 'secrets.json.enc'), 'utf8')
    expect(vault).not.toContain(token)
    expect(vault).toContain('electron-safe-storage-v1')
    expect(status(await createEaselServiceConfiguration(bundle).read(id, stores))).toEqual(
      status(result)
    )
  })
  it('preserves aliases and rejects placeholders as configured values', async () => {
    await service.update(id, stores, { env: 'OPENAI_API_KEY', value: token }, true)
    await service.update(id, stores, { env: 'IMG_API_KEY', value: 'your-api-key' }, true)
    const result = await service.read(id, stores)
    expect(status(result)).toEqual(
      originalStatus({ OPENAI_API_KEY: token, IMG_API_KEY: 'your-api-key' })
    )
    expect(
      result.groups[0].providers[0].keys.find((field) => field.env === 'IMG_API_KEY')?.configuredVia
    ).toBe('OPENAI_API_KEY')
  })
  it('matches original readiness for every provider using only its required fields', async () => {
    const configuration = await service.read(id, stores)
    for (const group of configuration.groups) {
      for (const provider of group.providers) {
        const environment: Record<string, string> = {}
        for (const field of provider.keys.filter((key) => key.required)) {
          environment[field.env] = field.choices[0] ?? token
        }
        const providerStores: Pick<PluginHostServices, 'settings' | 'secrets'> = {
          ...stores,
          settings: {
            ...stores.settings,
            getAll: () =>
              Object.fromEntries(
                Object.entries(environment).map(([key, value]) => [`easel.service.${key}`, value])
              )
          },
          secrets: {
            ...stores.secrets,
            get: (_plugin, key) => ({
              ok: true,
              value: environment[key.replace('easel.service.', '')] ?? null
            })
          }
        }
        expect(
          status(await service.read(id, providerStores)),
          `${group.skill}/${provider.id}`
        ).toEqual(originalStatus(environment))
      }
    }
  })
  it('stores public parameters in settings and clears only the requested field', async () => {
    await service.update(
      id,
      stores,
      { env: 'IMG_BASE_URL', value: 'https://media.example.invalid/v1' },
      false
    )
    await service.update(id, stores, { env: 'IMG_API_KEY', value: token }, true)
    const result = await service.update(id, stores, { env: 'IMG_API_KEY', value: '' }, true)
    expect(
      result.groups[0].providers[0].keys.find((field) => field.env === 'IMG_API_KEY')?.configured
    ).toBe(false)
    expect(stores.settings.getAll(id)['easel.service.IMG_BASE_URL']).toBe(
      'https://media.example.invalid/v1'
    )
  })
  it('rejects unknown fields, secret/plain permission mixing, and another plugin', async () => {
    for (const request of [
      { env: 'UNREGISTERED', value: token },
      { env: 'IMG_API_KEY', value: token }
    ]) {
      await expect(service.update(id, stores, request, false)).rejects.toThrow()
    }
    await expect(service.read('other.plugin', stores)).rejects.toThrow('belongs to Easel')
    await expect(
      service.update(id, stores, { env: 'IMG_API_KEY', value: 'key\nINJECT=value' }, true)
    ).rejects.toThrow('unsupported characters')
  })
  it('fails without OS encryption and preserves previous configuration', async () => {
    await service.update(id, stores, { env: 'IMG_API_KEY', value: token }, true)
    crypto.available = false
    await expect(
      service.update(
        id,
        stores,
        { env: 'IMG_API_KEY', value: 'replacementFixtureCredential' },
        true
      )
    ).rejects.toThrow('encryption')
    crypto.available = true
    expect(stores.secrets.get(id, 'easel.service.IMG_API_KEY')).toEqual({ ok: true, value: token })
  })
  it('rejects a result that accidentally exposes a secret field value', async () => {
    const result = await service.read(id, stores)
    const field = result.groups[0].providers[0].keys.find((item) => item.secret)
    expect(field).toBeDefined()
    if (field) {
      field.value = token
    }
    expect(easelServiceConfigurationSchema.safeParse(result).success).toBe(false)
  })
})

it('stores the original WeChat account fields in the existing encrypted owner and cold-reads without exposing its secret', async () => {
  await service.update(id, stores, { env: 'WECHAT_APP_ID', value: 'wxFixtureAccount' }, false)
  await service.update(id, stores, { env: 'WECHAT_APP_SECRET', value: token }, true)
  await service.update(id, stores, { env: 'WECHAT_ACCOUNT_NAME', value: '原公众号' }, false)
  await service.update(id, stores, { env: 'WECHAT_AUTHOR', value: '原作者' }, false)
  const value = await createEaselServiceConfiguration(bundle).read(id, stores)
  const group = value.groups.find((row) => row.skill === 'skill-wechat-publisher')
  expect(group?.configured).toBe(true)
  expect(
    group?.providers[0].keys.find((key) => key.env === 'WECHAT_APP_SECRET')?.value
  ).toBeUndefined()
  expect(group?.settings.find((key) => key.env === 'WECHAT_AUTHOR')?.value).toBe('原作者')
  expect(JSON.stringify(value)).not.toContain(token)
  expect(
    await readFile(join(pluginDataDir(directory, id), 'secrets.json.enc'), 'utf8')
  ).not.toContain(token)
})
it('rejects control characters and unbounded account labels without broadening credential validation', async () => {
  for (const value of ['line\nbreak', 'null\u0000byte', 'a'.repeat(181)]) {
    await expect(
      service.update(id, stores, { env: 'WECHAT_AUTHOR', value }, false)
    ).rejects.toThrow('unsupported characters')
  }
  await expect(
    service.update(id, stores, { env: 'WECHAT_APP_SECRET', value: '中文密钥' }, true)
  ).rejects.toThrow('unsupported characters')
})
