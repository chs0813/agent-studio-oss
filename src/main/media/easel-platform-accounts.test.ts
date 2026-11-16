import { expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import {
  createEaselPlatformAccounts,
  createEaselPlatformAccountHostServices
} from './easel-platform-accounts'
import type { BrowserTabListResult } from '../../shared/runtime-browser-contracts'
import { EASEL_PLUGIN_KEY } from '../../shared/plugins/plugin-bundled-identity'

function fixture() {
  const values = new Map<string, string>()
  const profile = {
    id: 'profile-fixture',
    scope: 'isolated' as const,
    partition: 'persist:fixture',
    label: 'Fixture account',
    source: null
  }
  const runtime = {
    browserProfileList: vi.fn(async () => ({ profiles: [profile] })),
    browserProfileCreate: vi.fn(async () => ({ profile })),
    browserTabList: vi.fn(async (): Promise<BrowserTabListResult> => ({ tabs: [] })),
    browserTabCreate: vi.fn(async () => ({ browserPageId: 'page-fixture' })),
    browserTabSwitch: vi.fn(async () => ({ switched: 0, browserPageId: 'page-fixture' })),
    browserEval: vi.fn(async () => ({
      result: JSON.stringify({ status: 'logged_in', name: '测试账号', avatar: '' }),
      origin: 'https://cp.kuaishou.com'
    }))
  }
  const input = {
    bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
    runtime,
    settings: {
      get: (key: string) => values.get(key),
      set: (key: string, value: string) => {
        values.set(key, value)
        return { ok: true as const }
      }
    },
    resolveContext: vi.fn(async () => ({ path: '/fixture', executionHostId: 'local' as const }))
  }
  return { values, profile, runtime, input, service: createEaselPlatformAccounts(input) }
}

it('limits the native host binding to Easel and preserves the internally selected workspace', async () => {
  const f = fixture()
  const owner = createEaselPlatformAccountHostServices(f.input, f.runtime, f.input.settings)
  expect(() =>
    owner.execute('unrelated.plugin', { operation: 'accounts.list' }, 'path:/selected')
  ).toThrow('belongs to Easel')
  expect(f.input.resolveContext).not.toHaveBeenCalled()
  await owner.execute(EASEL_PLUGIN_KEY, { operation: 'accounts.list' }, 'path:/selected')
  expect(f.input.resolveContext).toHaveBeenCalledExactlyOnceWith('path:/selected')
})

it('lists all seven platforms without opening browsers or inferring a login from profiles', async () => {
  const f = fixture()
  const result = await f.service.execute({ operation: 'accounts.list' })
  expect(result.kind).toBe('platform_accounts')
  if (result.kind !== 'platform_accounts') {
    throw new Error('Wrong account result')
  }
  expect(result.items).toHaveLength(7)
  expect(result.items.find((x) => x.platform === 'xiaohongshu')?.owner).toBe('shared_xhs_auth')
  expect(result.items.every((x) => x.status === 'not_checked')).toBe(true)
  expect(f.runtime.browserTabCreate).not.toHaveBeenCalled()
  expect(f.runtime.browserEval).not.toHaveBeenCalled()
})

it.each(['douyin', 'kuaishou', 'weixin-channels', 'zhihu', 'bilibili', 'wechat-oa'] as const)(
  'opens %s through the existing profile/tab owners and no platform subprocess',
  async (platform) => {
    const f = fixture()
    const result = await f.service.execute({ operation: 'accounts.browser.open', platform })
    expect(result).toMatchObject({
      kind: 'account_browser',
      platform,
      profileId: f.profile.id,
      reused: false
    })
    expect(f.runtime.browserProfileCreate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scope: 'isolated' })
    )
    expect(f.runtime.browserTabCreate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        url: expect.stringMatching(/^https:\/\//),
        profileId: f.profile.id,
        worktree: 'path:/fixture',
        activate: true
      })
    )
  }
)

it('keeps concurrent opens scoped to their resolved workspaces while sharing one platform profile', async () => {
  const f = fixture()
  f.input.resolveContext.mockImplementation(async (selector?: string) => ({
    path: selector === 'id:a' ? '/a' : '/b',
    executionHostId: 'local'
  }))
  await Promise.all([
    f.service.execute({ operation: 'accounts.browser.open', platform: 'kuaishou' }, 'id:a'),
    f.service.execute({ operation: 'accounts.browser.open', platform: 'kuaishou' }, 'id:b')
  ])
  expect(f.runtime.browserProfileCreate).toHaveBeenCalledTimes(1)
  expect(f.runtime.browserTabCreate).toHaveBeenCalledTimes(2)
  expect(f.runtime.browserTabCreate).toHaveBeenCalledWith(
    expect.objectContaining({ worktree: 'path:/a' })
  )
  expect(f.runtime.browserTabCreate).toHaveBeenCalledWith(
    expect.objectContaining({ worktree: 'path:/b' })
  )
})

it('reuses a bound native profile on cold reopen and preserves the existing login tab', async () => {
  const f = fixture()
  await f.service.execute({
    operation: 'accounts.browser.bind',
    platform: 'kuaishou',
    profileId: f.profile.id
  })
  const tab = {
    browserPageId: 'existing-page',
    index: 0,
    url: 'https://cp.kuaishou.com/article/publish/video',
    title: 'Creator',
    active: false,
    profileId: f.profile.id
  }
  f.runtime.browserTabList.mockResolvedValue({ tabs: [tab] })
  const cold = createEaselPlatformAccounts(f.input)
  const result = await cold.execute({ operation: 'accounts.browser.open', platform: 'kuaishou' })
  expect(result).toMatchObject({
    kind: 'account_browser',
    profileId: f.profile.id,
    browserPageId: 'existing-page',
    reused: true
  })
  expect(f.runtime.browserTabCreate).not.toHaveBeenCalled()
  expect(f.runtime.browserProfileCreate).not.toHaveBeenCalled()
  expect(f.runtime.browserTabSwitch).toHaveBeenCalledExactlyOnceWith({
    page: 'existing-page',
    worktree: 'path:/fixture',
    focus: true
  })
})

it('uses an explicit native check and refuses pages outside the bound platform/profile', async () => {
  const f = fixture()
  await f.service.execute({
    operation: 'accounts.browser.bind',
    platform: 'kuaishou',
    profileId: f.profile.id
  })
  const tab = {
    browserPageId: 'page-fixture',
    index: 0,
    url: 'https://cp.kuaishou.com/article/publish/video',
    title: 'Creator',
    active: false,
    profileId: f.profile.id
  }
  f.runtime.browserTabList.mockResolvedValue({ tabs: [tab] })
  expect(
    await f.service.execute({ operation: 'accounts.browser.check', platform: 'kuaishou' })
  ).toMatchObject({ status: 'logged_in', name: '测试账号' })
  f.runtime.browserEval.mockClear()
  f.runtime.browserTabList.mockResolvedValue({
    tabs: [{ ...tab, url: 'https://unrelated.example/' }]
  })
  expect(
    await f.service.execute({ operation: 'accounts.browser.check', platform: 'kuaishou' })
  ).toMatchObject({ status: 'unverifiable' })
  expect(f.runtime.browserEval).not.toHaveBeenCalled()
})

it.each(['login', 'check', 'logout'] as const)(
  'prepares only the shared XHS %s task without starting an Agent or browser',
  async (intent) => {
    const f = fixture()
    const result = await f.service.execute({
      operation: 'accounts.auth.prepare',
      platform: 'xiaohongshu',
      intent
    })
    expect(result).toMatchObject({ kind: 'account_auth_task', capabilityId: 'skill:xhs-auth' })
    if (result.kind !== 'account_auth_task') {
      throw new Error('Wrong authentication draft')
    }
    expect(result.prompt).toContain('xhs-auth')
    expect(result.prompt).toContain('不发布')
    if (intent === 'logout') {
      expect(result.prompt).toContain('delete-cookies')
      expect(result.prompt).toContain('不随后触发登录检查或二维码')
    }
    expect(f.runtime.browserProfileCreate).not.toHaveBeenCalled()
    expect(f.runtime.browserTabCreate).not.toHaveBeenCalled()
  }
)

it('rejects SSH before local profile reads and never substitutes a missing bound profile', async () => {
  const f = fixture()
  const remote = createEaselPlatformAccounts({
    ...f.input,
    resolveContext: async () => ({ path: '/remote', executionHostId: 'ssh:fixture' })
  })
  await expect(remote.execute({ operation: 'accounts.list' })).rejects.toThrow('no local fallback')
  expect(f.runtime.browserProfileList).not.toHaveBeenCalled()
  await f.service.execute({
    operation: 'accounts.browser.bind',
    platform: 'kuaishou',
    profileId: f.profile.id
  })
  f.runtime.browserProfileList.mockResolvedValue({ profiles: [] })
  await expect(
    f.service.execute({ operation: 'accounts.browser.open', platform: 'kuaishou' })
  ).rejects.toThrow('profile')
  expect(f.runtime.browserProfileCreate).not.toHaveBeenCalled()
})

it('allows an explicit fresh binding without removing the previous native profile', async () => {
  const f = fixture()
  await f.service.execute({
    operation: 'accounts.browser.bind',
    platform: 'kuaishou',
    profileId: f.profile.id
  })
  await f.service.execute({
    operation: 'accounts.browser.bind',
    platform: 'kuaishou',
    profileId: null
  })
  const accounts = await f.service.execute({ operation: 'accounts.list' })
  expect(accounts).toMatchObject({ profiles: [{ id: f.profile.id }] })
  if (accounts.kind !== 'platform_accounts') {
    throw new Error('Wrong account list')
  }
  expect(accounts.items.find((item) => item.platform === 'kuaishou')?.profileId).toBeNull()
  expect(f.runtime.browserProfileCreate).not.toHaveBeenCalled()
})
