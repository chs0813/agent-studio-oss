// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BrowserProfileNetworkEgressSettings } from './BrowserProfileNetworkEgressSettings'

const { refreshSettings, listProfiles, assign } = vi.hoisted(() => ({
  refreshSettings: vi.fn(),
  listProfiles: vi.fn(),
  assign: vi.fn()
}))
vi.mock('../../store', () => ({
  useAppStore: (selector: (state: { fetchSettings: typeof refreshSettings }) => unknown) =>
    selector({ fetchSettings: refreshSettings })
}))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => String(values?.[key] ?? ''))
}))
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  refreshSettings.mockReset().mockResolvedValue(undefined)
  assign.mockReset().mockResolvedValue({ profileId: 'one', egressId: 'application' })
  listProfiles.mockReset().mockResolvedValue([
    {
      id: 'one',
      label: 'Local profile',
      scope: 'isolated',
      partition: 'persist:test',
      source: null
    }
  ])
  Object.assign(window, {
    api: { browser: { sessionListProfiles: listProfiles, sessionAssignNetworkEgress: assign } }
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

async function apply(): Promise<void> {
  const button = container.querySelector('button[aria-label="Apply exit for Local profile"]')
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Missing resource apply button')
  }
  await act(async () => {
    button.click()
  })
}

it('sends only the selected profile operation, including exit IDs that resemble UI choices', async () => {
  await act(async () =>
    root.render(
      <BrowserProfileNetworkEgressSettings
        settings={{
          networkEgresses: [
            {
              id: 'application',
              name: 'Office',
              proxyUrl: 'http://user:fixture@proxy.example:8080'
            }
          ],
          networkEgressBindings: [
            {
              kind: 'browser_profile',
              executionHostId: 'local',
              resourceId: 'one',
              egressId: 'application'
            }
          ]
        }}
      />
    )
  )
  await apply()
  expect(assign).toHaveBeenCalledWith({ profileId: 'one', egressId: 'application' })
  expect(refreshSettings).toHaveBeenCalledOnce()
  expect(container.textContent).not.toContain('fixture')
})

it('uses null for the application policy when no resource binding exists', async () => {
  await act(async () => root.render(<BrowserProfileNetworkEgressSettings settings={{}} />))
  await apply()
  expect(assign).toHaveBeenCalledWith({ profileId: 'one', egressId: null })
})

it('shows an unconfirmed application failure and refreshes actual persisted state', async () => {
  assign.mockRejectedValue(new Error('original owner failed'))
  await act(async () => root.render(<BrowserProfileNetworkEgressSettings settings={{}} />))
  await apply()
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Unable to confirm the exit'
  )
  expect(refreshSettings).toHaveBeenCalledOnce()
})
