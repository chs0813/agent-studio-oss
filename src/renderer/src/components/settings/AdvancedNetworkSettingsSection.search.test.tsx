// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createGlobalSettingsFixture } from '../../../../shared/global-settings-test-fixture'
import { AdvancedNetworkSettingsSection } from './AdvancedNetworkSettingsSection'

const { search } = vi.hoisted(() => ({ search: { query: '' } }))
vi.mock('../../store', () => ({
  useAppStore: (
    selector: (state: {
      settingsSearchQuery: string
      updateSettingsOrThrow: () => Promise<void>
    }) => unknown
  ) => selector({ settingsSearchQuery: search.query, updateSettingsOrThrow: async () => {} })
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('./BrowserProfileNetworkEgressSettings', () => ({
  BrowserProfileNetworkEgressSettings: () => null
}))
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

it.each(['Network exits', 'egress'])(
  'keeps the exit directory visible when searching for %s',
  async (query) => {
    search.query = query
    await act(async () =>
      root.render(
        <AdvancedNetworkSettingsSection
          settings={createGlobalSettingsFixture()}
          updateSettings={async () => {}}
        />
      )
    )
    expect(container.querySelector('#network-egress-name')).not.toBeNull()
  }
)
