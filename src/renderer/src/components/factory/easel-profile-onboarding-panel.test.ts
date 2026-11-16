// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  actions: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, handler: () => Promise<void>) =>
      mocks.actions.set(id, handler)
  })
)
afterEach(() => {
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.actions.clear()
  vi.resetModules()
})
function field(id: string) {
  const target = document.getElementById(id)
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
    throw new Error(`Missing form field ${id}`)
  }
  return target
}
async function open() {
  const root = resolve('resources/plugins/launch/agent-studio.easel/frontend')
  document.body.innerHTML = readFileSync(resolve(root, 'content-panels.html'), 'utf8')
  const panel = await import(resolve(root, 'profile-onboarding.js'))
  const refresh = vi.fn()
  panel.bindProfileOnboarding(refresh)
  field('profile-name').value = ' 摄影课程 '
  field('profile-build-direction').value = ' 新手摄影 '
  const platform = document.querySelector('[data-profile-platform="小红书"]')
  const link = document.querySelector('[data-profile-link="小红书"]')
  if (!(platform instanceof HTMLInputElement && link instanceof HTMLInputElement)) {
    throw new Error('Missing source platform controls')
  }
  platform.checked = true
  link.value = 'https://example.com/public-home'
  return refresh
}
it('saves the structured baseline once and selects the new panel profile without preparing a task', async () => {
  const refresh = await open()
  await mocks.actions.get('profile-build-baseline')?.()
  expect(mocks.content).toHaveBeenCalledExactlyOnceWith('profiles.create', {
    name: '摄影课程',
    form: {
      platforms: ['小红书'],
      links: { 小红书: 'https://example.com/public-home' },
      accountStage: '全新起号',
      direction: '新手摄影',
      reason: '',
      goal: '',
      formats: '',
      likes: '',
      tone: '',
      avoid: ''
    }
  })
  expect(refresh).toHaveBeenCalledExactlyOnceWith(0, '摄影课程')
  expect(field('profile-name').value).toBe('')
  expect(document.getElementById('profile-status')?.textContent).toContain('未分析字段')
})
it('prepares only the explicitly selected existing profile and preserves the form', async () => {
  const refresh = await open()
  const selected = document.getElementById('profile-list')
  if (!(selected instanceof HTMLSelectElement)) {
    throw new Error('Missing profile selection')
  }
  selected.append(Object.assign(document.createElement('option'), { value: '原画像' }))
  selected.value = '原画像'
  await mocks.actions.get('profile-build-task')?.()
  expect(mocks.content).toHaveBeenCalledExactlyOnceWith('profiles.buildTask', {
    name: '原画像',
    form: expect.objectContaining({ direction: '新手摄影' })
  })
  expect(refresh).not.toHaveBeenCalled()
  expect(field('profile-name').value).toBe(' 摄影课程 ')
  expect(document.getElementById('profile-status')?.textContent).toContain('检查后发送')
})
it('preserves user input after duplicate refusal and rejects enhancement with no profile', async () => {
  const refresh = await open()
  mocks.content.mockRejectedValueOnce(new Error('Profile already exists'))
  await expect(mocks.actions.get('profile-build-baseline')?.()).rejects.toThrow('already exists')
  expect(refresh).not.toHaveBeenCalled()
  expect(field('profile-name').value).toBe(' 摄影课程 ')
  expect(field('profile-build-direction').value).toBe(' 新手摄影 ')
  mocks.content.mockClear()
  await expect(mocks.actions.get('profile-build-task')?.()).rejects.toThrow('Choose an existing')
  expect(mocks.content).not.toHaveBeenCalled()
  for (const link of document.querySelectorAll('[data-profile-link]')) {
    expect(link.getAttribute('aria-label')).toBe(
      `${link.getAttribute('data-profile-link')}公开主页`
    )
  }
})
