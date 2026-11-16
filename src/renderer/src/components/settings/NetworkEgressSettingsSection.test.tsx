// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NetworkEgressSettingsSection } from './NetworkEgressSettingsSection'

const { save } = vi.hoisted(() => ({ save: vi.fn() }))
vi.mock('../../store', () => ({
  useAppStore: (selector: (state: { updateSettingsOrThrow: typeof save }) => unknown) =>
    selector({ updateSettingsOrThrow: save })
}))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => String(values?.[key] ?? ''))
}))

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  save.mockReset().mockResolvedValue(undefined)
  Object.assign(window, {
    api: { browser: { sessionListProfiles: vi.fn().mockResolvedValue([]) } }
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  Reflect.deleteProperty(window, 'api')
})

async function enter(id: string, value: string): Promise<void> {
  const input = container.querySelector(`#${id}`)
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Missing input ${id}`)
  }
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function submit(): Promise<void> {
  const form = container.querySelector('form')
  if (!form) {
    throw new Error('Missing exit form')
  }
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
}

async function click(selector: string): Promise<void> {
  const element = container.querySelector(selector)
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Missing element ${selector}`)
  }
  await act(async () => {
    element.click()
  })
}

it('saves a normalized named exit through the existing settings owner without changing the app proxy', async () => {
  await act(async () => root.render(<NetworkEgressSettingsSection settings={{}} />))
  await enter('network-egress-name', '  Office  ')
  await enter('network-egress-url', ' http://user:fixture@proxy.example:8080/path ')
  await submit()

  expect(save).toHaveBeenCalledWith({
    networkEgresses: [
      {
        id: expect.any(String),
        name: 'Office',
        proxyUrl: 'http://user:fixture@proxy.example:8080',
        allowShared: false
      }
    ]
  })
})

it('shows occupancy and prevents deleting a bound exit without exposing its credentials as text', async () => {
  await act(async () =>
    root.render(
      <NetworkEgressSettingsSection
        settings={{
          networkEgresses: [
            { id: 'office', name: 'Office', proxyUrl: 'http://user:fixture@proxy.example:8080' }
          ],
          networkEgressBindings: [
            {
              kind: 'browser_profile',
              executionHostId: 'local',
              resourceId: 'one',
              egressId: 'office'
            }
          ]
        }}
      />
    )
  )
  const remove = container.querySelector('button[aria-label="Delete Office"]')
  expect(remove).toBeInstanceOf(HTMLButtonElement)
  expect(remove?.hasAttribute('disabled')).toBe(true)
  expect(container.textContent).toContain('Used by 1 resources')
  expect(container.textContent).not.toContain('fixture')
})

it('keeps the draft and reports persistence failures instead of showing a successful save', async () => {
  save.mockRejectedValue(new Error('write unavailable'))
  await act(async () => root.render(<NetworkEgressSettingsSection settings={{}} />))
  await enter('network-egress-name', 'Office')
  await enter('network-egress-url', 'http://proxy.example:8080')
  await submit()

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Unable to save network exits'
  )
  const input = container.querySelector('#network-egress-name')
  expect(input instanceof HTMLInputElement && input.value).toBe('Office')
})

it('counts a retained old route as occupied while a browser switch remains unconfirmed', async () => {
  await act(async () =>
    root.render(
      <NetworkEgressSettingsSection
        settings={{
          networkEgresses: [
            { id: 'old', name: 'Old route', proxyUrl: 'http://old.example:8080' },
            { id: 'new', name: 'New route', proxyUrl: 'http://new.example:8080' }
          ],
          networkEgressBindings: [
            {
              kind: 'browser_profile',
              executionHostId: 'local',
              resourceId: 'switching',
              egressId: 'new',
              retainedEgressIds: ['old']
            }
          ]
        }}
      />
    )
  )
  expect(
    container.querySelector('button[aria-label="Delete Old route"]')?.hasAttribute('disabled')
  ).toBe(true)
  expect(
    container.querySelector('button[aria-label="Delete New route"]')?.hasAttribute('disabled')
  ).toBe(true)
  expect(container.textContent?.match(/Used by 1 resources/g)).toHaveLength(2)
})

it('rejects invalid proxy URLs before persistence', async () => {
  await act(async () => root.render(<NetworkEgressSettingsSection settings={{}} />))
  await enter('network-egress-name', 'Office')
  await enter('network-egress-url', 'file:///tmp/fixture')
  await submit()
  expect(save).not.toHaveBeenCalled()
  expect(container.querySelector('[role="alert"]')).not.toBeNull()
})

it('preserves the exit identity and URL when editing its name', async () => {
  const exit = { id: 'office', name: 'Office', proxyUrl: 'http://user:fixture@proxy.example:8080' }
  await act(async () =>
    root.render(<NetworkEgressSettingsSection settings={{ networkEgresses: [exit] }} />)
  )
  await click('button[aria-label="Edit Office"]')
  await enter('network-egress-name', 'Office renamed')
  await submit()
  expect(save).toHaveBeenCalledWith({
    networkEgresses: [{ ...exit, name: 'Office renamed', allowShared: false }]
  })
})

it('requires releasing other resources before disabling sharing', async () => {
  const exit = {
    id: 'office',
    name: 'Office',
    proxyUrl: 'http://proxy.example:8080',
    allowShared: true
  }
  const networkEgressBindings = ['one', 'two'].map((resourceId) => ({
    kind: 'browser_profile' as const,
    executionHostId: 'local',
    resourceId,
    egressId: 'office'
  }))
  await act(async () =>
    root.render(
      <NetworkEgressSettingsSection settings={{ networkEgresses: [exit], networkEgressBindings }} />
    )
  )
  await click('button[aria-label="Edit Office"]')
  await click('#network-egress-shared')
  await submit()
  expect(save).not.toHaveBeenCalled()
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('resource assignments')
})

it('refuses to report a successful edit after the exit was removed elsewhere', async () => {
  const exit = { id: 'office', name: 'Office', proxyUrl: 'http://proxy.example:8080' }
  await act(async () =>
    root.render(<NetworkEgressSettingsSection settings={{ networkEgresses: [exit] }} />)
  )
  await click('button[aria-label="Edit Office"]')
  await act(async () => root.render(<NetworkEgressSettingsSection settings={{}} />))
  await submit()
  expect(save).not.toHaveBeenCalled()
  expect(container.querySelector('[role="alert"]')).not.toBeNull()
})
