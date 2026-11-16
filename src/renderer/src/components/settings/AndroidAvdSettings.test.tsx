// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AndroidAvdCatalog } from '../../../../shared/android-avd-resources'
import { AndroidAvdSettings } from './AndroidAvdSettings'

const { rpc, select, refresh, confirm, search } = vi.hoisted(() => ({
  rpc: vi.fn(),
  select: vi.fn(),
  refresh: vi.fn(),
  confirm: vi.fn(),
  search: { query: '' }
}))
vi.mock('@/runtime/runtime-rpc-client', () => ({ callRuntimeRpc: rpc }))
vi.mock('../confirmation-dialog-context', () => ({ useConfirmationDialog: () => confirm }))
vi.mock('../../store', () => ({
  useAppStore: (selector: (state: { settingsSearchQuery: string }) => unknown) =>
    selector({ settingsSearchQuery: search.query })
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => String(values?.[key] ?? ''))
}))
let root: Root
let container: HTMLDivElement
const image = 'system-images;android-35;google_apis;arm64-v8a'
const catalog: AndroidAvdCatalog = {
  images: [image],
  exits: [{ id: 'east', name: 'East', supported: true, allowShared: false, busy: true }],
  instances: [
    { name: 'stable-phone', state: 'stopped', egressId: 'east' },
    { name: 'running-phone', state: 'running', egressId: null }
  ]
}
beforeEach(() => {
  search.query = ''
  rpc.mockReset().mockResolvedValue(catalog)
  confirm.mockReset().mockResolvedValue(true)
  select.mockReset().mockResolvedValue(undefined)
  refresh.mockReset().mockResolvedValue(undefined)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})
async function render() {
  await act(async () =>
    root.render(<AndroidAvdSettings selectedDevice={null} onSelect={select} onRefresh={refresh} />)
  )
}
async function click(element: Element | null | undefined) {
  if (!(element instanceof HTMLElement)) {
    throw new Error('Missing Android action')
  }
  await act(async () => element.click())
}

it('creates through the selected runtime owner using only an installed image and stable name', async () => {
  await render()
  const input = container.querySelector('#android-avd-name')
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('Missing name input')
  }
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      input,
      'new-phone'
    )
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () =>
    container
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  )
  expect(rpc).toHaveBeenLastCalledWith({ kind: 'local' }, 'emulator.androidAvd', {
    action: 'create',
    name: 'new-phone',
    systemImage: image
  })
  expect(refresh).toHaveBeenCalledOnce()
})

it('uses the persistent AVD name and prevents changing or deleting a running instance', async () => {
  await render()
  await click(
    [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Use instance'
    )
  )
  expect(select).toHaveBeenCalledWith('stable-phone')
  expect(container.querySelector('button[aria-label="Delete running-phone"]')).toHaveProperty(
    'disabled',
    true
  )
  expect(container.querySelector('button[aria-label="Exit for running-phone"]')).toHaveProperty(
    'disabled',
    true
  )
})

it('requires explicit confirmation before retiring the device and refreshes the original inventory', async () => {
  await render()
  confirm.mockResolvedValueOnce(false)
  await click(container.querySelector('button[aria-label="Delete stable-phone"]'))
  expect(rpc).toHaveBeenCalledTimes(1)
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Delete stable-phone',
      confirmVariant: 'destructive',
      description:
        'Permanently delete this virtual device and its data. Its exit is released only after retirement is confirmed.'
    })
  )
  await click(container.querySelector('button[aria-label="Delete stable-phone"]'))
  expect(rpc).toHaveBeenLastCalledWith({ kind: 'local' }, 'emulator.androidAvd', {
    action: 'retire',
    name: 'stable-phone'
  })
  expect(refresh).toHaveBeenCalledOnce()
})

it('keeps the visible inventory when a retirement cannot be verified', async () => {
  await render()
  rpc.mockRejectedValueOnce(new Error('android_avd_state_unverifiable'))
  await click(container.querySelector('button[aria-label="Delete stable-phone"]'))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'its exit remains reserved'
  )
  expect(container.textContent).toContain('stable-phone')
  expect(refresh).not.toHaveBeenCalled()
})

it('shows the instance controls for matching settings search and hides them for unrelated queries', async () => {
  search.query = 'Android instances'
  await render()
  expect(container.textContent).toContain('stable-phone')
  search.query = 'unrelated billing'
  await render()
  expect(container.textContent).toBe('')
})
