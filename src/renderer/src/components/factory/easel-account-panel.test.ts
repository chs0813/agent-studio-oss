// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(
  (): {
    call: ReturnType<typeof vi.fn>
    actions: Map<string, () => Promise<void>>
    running: Promise<void>[]
  } => ({ call: vi.fn(), actions: new Map(), running: [] })
)
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    call: mocks.call,
    element: (id: string) => document.getElementById(id),
    option: (value: string, textContent: string) =>
      Object.assign(document.createElement('option'), { value, textContent }),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.actions.set(id, handler),
    runAction: (_id: string, _status: string, handler: () => Promise<void>) => {
      const promise = handler()
      mocks.running.push(promise)
      return promise
    }
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.call.mockReset()
  mocks.actions.clear()
  mocks.running.length = 0
  vi.resetModules()
})
const initial = {
  kind: 'platform_accounts',
  items: [
    {
      platform: 'xiaohongshu',
      name: '小红书',
      owner: 'shared_xhs_auth',
      profileId: null,
      profileAvailable: false,
      status: 'not_checked'
    },
    {
      platform: 'kuaishou',
      name: '快手',
      owner: 'studio_browser',
      profileId: 'fixture-profile',
      profileAvailable: true,
      status: 'not_checked'
    },
    {
      platform: 'wechat-oa',
      name: '公众号',
      owner: 'studio_browser',
      profileId: null,
      profileAvailable: false,
      status: 'not_checked'
    }
  ],
  profiles: [{ id: 'fixture-profile', label: 'Existing session', scope: 'isolated' }]
}
async function load() {
  document.body.innerHTML = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/frontend/account-panel.html'),
    'utf8'
  )
  const panel =
    await import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/account-panel.js')
  mocks.call.mockResolvedValue({ ok: true, value: initial })
  await panel.refreshAccounts()
  return panel
}
async function click(id: string) {
  document.getElementById(id)?.click()
  await Promise.all(mocks.running.splice(0))
}

it('lists account entries without automatically logging in or checking their browsers', async () => {
  await load()
  expect(mocks.call).toHaveBeenCalledExactlyOnceWith('easel.accounts.read', {
    operation: 'accounts.list'
  })
  expect(document.querySelector('[data-account-session="kuaishou"]')?.textContent).toContain(
    '未检查'
  )
})
it('sends only the selected platform for a native identity check and distinguishes unverifiable results', async () => {
  await load()
  mocks.call.mockClear()
  mocks.call.mockResolvedValue({
    ok: true,
    value: {
      kind: 'account_session',
      platform: 'kuaishou',
      status: 'unverifiable',
      name: '',
      avatar: '',
      message: 'Session unavailable',
      checkedAt: '2026-10-14T00:00:00Z'
    }
  })
  await click('account-kuaishou-check')
  expect(mocks.call).toHaveBeenCalledExactlyOnceWith('easel.accounts.read', {
    operation: 'accounts.browser.check',
    platform: 'kuaishou'
  })
  expect(document.querySelector('[data-account-session="kuaishou"]')?.getAttribute('role')).toBe(
    'alert'
  )
})
it('uses the existing shared XHS authentication draft and never submits phone or cookie data', async () => {
  await load()
  mocks.call.mockClear()
  mocks.call.mockResolvedValue({
    ok: true,
    value: {
      kind: 'account_auth_task',
      platform: 'xiaohongshu',
      capabilityId: 'skill:xhs-auth',
      prompt: 'Shared authentication'
    }
  })
  await click('account-xhs-login')
  expect(mocks.call).toHaveBeenCalledExactlyOnceWith('easel.accounts.read', {
    operation: 'accounts.auth.prepare',
    platform: 'xiaohongshu',
    intent: 'login'
  })
  expect(document.querySelector('[data-account-session="xiaohongshu"]')?.textContent).toContain(
    '草稿已准备'
  )
})

it('requires explicit binding to recover a removed profile or select a fresh one', async () => {
  const panel = await load()
  const removed = {
    ...initial,
    items: initial.items.map((item) =>
      item.platform === 'kuaishou' ? { ...item, profileAvailable: false } : item
    )
  }
  mocks.call.mockResolvedValue({ ok: true, value: removed })
  await panel.refreshAccounts()
  expect(document.querySelector('[data-account-session="kuaishou"]')?.textContent).toContain(
    '原会话已移除'
  )
  mocks.call.mockClear()
  mocks.call.mockResolvedValueOnce({
    ok: true,
    value: { kind: 'account_binding', platform: 'kuaishou', profileId: null }
  })
  mocks.call.mockResolvedValue({
    ok: true,
    value: {
      ...removed,
      items: removed.items.map((item) =>
        item.platform === 'kuaishou' ? { ...item, profileId: null } : item
      )
    }
  })
  await click('account-kuaishou-bind')
  expect(mocks.call.mock.calls).toEqual([
    [
      'easel.accounts.write',
      { operation: 'accounts.browser.bind', platform: 'kuaishou', profileId: null }
    ],
    ['easel.accounts.read', { operation: 'accounts.list' }]
  ])
  expect(document.querySelector('[data-account-session="kuaishou"]')?.textContent).toContain(
    '未检查'
  )
})
it('prepares shared XHS logout and opens other platform owners without pretending to sign out', async () => {
  await load()
  mocks.call.mockClear()
  mocks.call.mockResolvedValue({ ok: true, value: {} })
  await click('account-xhs-logout')
  expect(mocks.call).toHaveBeenLastCalledWith('easel.accounts.read', {
    operation: 'accounts.auth.prepare',
    platform: 'xiaohongshu',
    intent: 'logout'
  })
  await click('account-kuaishou-logout')
  expect(mocks.call).toHaveBeenLastCalledWith('easel.accounts.write', {
    operation: 'accounts.browser.open',
    platform: 'kuaishou'
  })
  expect(document.querySelector('[data-account-session="kuaishou"]')?.textContent).toContain(
    '不会自动清除登录'
  )
})
