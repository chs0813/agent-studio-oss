// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  content: vi.fn(),
  call: vi.fn(),
  actions: new Map<string, () => Promise<void>>()
}))
vi.mock(
  '../../../../../resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js',
  () => ({
    content: mocks.content,
    call: mocks.call,
    option: (value: string, label: string) => {
      const node = document.createElement('option')
      node.value = value
      node.textContent = label
      return node
    },
    element: (id: string) => document.getElementById(id),
    bindAction: (id: string, _status: string, task: () => Promise<void>) =>
      mocks.actions.set(id, task),
    runAction: async (_id: string, _status: string, task: () => Promise<void>) => task()
  })
)
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.replaceChildren()
  mocks.content.mockReset()
  mocks.call.mockReset()
  mocks.actions.clear()
  vi.resetModules()
})
async function open() {
  document.body.innerHTML = readFileSync(
    resolve('resources/plugins/launch/agent-studio.easel/frontend/dashboard-panel.html'),
    'utf8'
  )
  return import('../../../../../resources/plugins/launch/agent-studio.easel/frontend/dashboard-platform-data.js')
}
function text(id: string) {
  return document.getElementById(id)?.textContent ?? ''
}
it('reads owner-checked accounts and frozen platform reports, and prepares only a readback draft', async () => {
  mocks.call.mockImplementation(async (_action: string, request: { operation: string }) =>
    request.operation === 'accounts.list'
      ? {
          ok: true,
          value: {
            items: [
              { platform: 'zhihu', owner: 'studio_browser' },
              { platform: 'xiaohongshu', owner: 'shared_xhs_auth' }
            ]
          }
        }
      : { ok: true, value: { status: 'logged_in' } }
  )
  mocks.content.mockImplementation(async (operation: string) =>
    operation === 'publication.reports'
      ? {
          kind: 'publication_reports',
          unreadable: 0,
          truncated: false,
          items: [
            {
              platforms: ['zhihu'],
              recordedAt: '2026-10-17T08:00:00Z',
              preview: 'Fixture: current account metrics',
              resultPath: 'outputs/publication-results/fixture.json'
            }
          ]
        }
      : {}
  )
  await open()
  await mocks.actions.get('dashboard-platform-refresh')?.()
  expect(text('dashboard-accounts-count')).toContain('1 已核实登录')
  expect(text('dashboard-accounts-count')).toContain('1 未知')
  expect(text('dashboard-platform-reports')).toContain('Fixture: current account metrics')
  expect(text('dashboard-platform-reports')).toContain('报告写入：2026-10-17T08:00:00Z')
  const choice = document.getElementById('dashboard-platform-choice')
  if (!(choice instanceof HTMLSelectElement)) {
    throw new Error('Missing platform selector')
  }
  choice.value = 'zhihu'
  await mocks.actions.get('dashboard-platform-collect')?.()
  expect(mocks.content).toHaveBeenCalledWith('publication.prepare', {
    mode: 'readback',
    draft: expect.objectContaining({ title: '', body: '', platforms: ['zhihu'] })
  })
  expect(text('dashboard-status')).toContain('请检查后执行')
})

it('keeps the latest refresh when an older report arrives late and exposes incomplete-source warnings', async () => {
  mocks.call.mockResolvedValue({ ok: false })
  const older = Promise.withResolvers<unknown>()
  let reads = 0
  const item = {
    platforms: ['zhihu'],
    recordedAt: '2026-10-17T08:00:00Z',
    resultPath: 'outputs/publication-results/fixture.json',
    preview: 'Newest fixture report'
  }
  mocks.content.mockImplementation((operation: string) => {
    if (operation === 'publication.reports') {
      return reads++ === 0
        ? older.promise
        : Promise.resolve({ unreadable: 1, truncated: true, items: [item] })
    }
    return Promise.resolve({})
  })
  const module = await open()
  const first = module.refreshPlatformData()
  await module.refreshPlatformData()
  older.resolve({
    unreadable: 0,
    truncated: false,
    items: [{ ...item, preview: 'Obsolete fixture' }]
  })
  await first
  expect(text('dashboard-platform-reports')).toContain('Newest fixture report')
  expect(text('dashboard-platform-reports')).not.toContain('Obsolete fixture')
  expect(text('dashboard-platform-reports')).toContain('不代表全部历史')
  expect(text('dashboard-accounts-count')).toContain('身份未知')
  const viewer = document.querySelector('#dashboard-platform-reports button')
  if (!(viewer instanceof HTMLButtonElement)) {
    throw new Error('Missing full report viewer')
  }
  viewer.click()
  expect(mocks.content).toHaveBeenCalledWith('outputs.viewer', { path: item.resultPath })
})
