// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UiViewHistory } from '../store/slices/ui/ui-slice-contract-core'
import { WorkshopSettingsWorkspace } from './workshop-settings-workspace'

const fixture = vi.hoisted(() => {
  const state: {
    previousViewBeforeSettings: UiViewHistory
    activeProjectExtension: 'super-factory' | null
  } = { previousViewBeforeSettings: 'super-factory', activeProjectExtension: null }
  return { state }
})
vi.mock('@/store', () => ({
  useAppStore: (selector: (state: typeof fixture.state) => unknown) => selector(fixture.state)
}))
vi.mock('../components/super-factory/SuperFactoryWorkspacePage', () => ({
  default: () => <textarea aria-label="Workshop draft" defaultValue="" />
}))
vi.mock('../components/project-extensions/ProjectExtensionWorkspace', () => ({
  default: () => <textarea aria-label="Workshop draft" defaultValue="" />
}))
beforeEach(() => {
  fixture.state.previousViewBeforeSettings = 'super-factory'
  fixture.state.activeProjectExtension = null
})
afterEach(cleanup)

it.each(['super-factory', 'terminal'] as const)(
  'retains the %s workshop form while visiting Settings, then releases it on another page',
  async (origin) => {
    fixture.state.previousViewBeforeSettings = origin
    fixture.state.activeProjectExtension = origin === 'terminal' ? 'super-factory' : null
    const view = render(<WorkshopSettingsWorkspace activeView={origin} />)
    const draft = await screen.findByRole('textbox', { name: 'Workshop draft' })
    fireEvent.change(draft, { target: { value: 'Reviewed source and unsent question' } })
    view.rerender(<WorkshopSettingsWorkspace activeView="settings" />)
    expect(screen.queryByRole('textbox', { name: 'Workshop draft' })).toBeNull()
    expect(draft.isConnected).toBe(true)
    view.rerender(<WorkshopSettingsWorkspace activeView={origin} />)
    expect(screen.getByRole('textbox', { name: 'Workshop draft' })).toBe(draft)
    expect(draft).toHaveProperty('value', 'Reviewed source and unsent question')
    view.rerender(<WorkshopSettingsWorkspace activeView="tasks" />)
    expect(draft.isConnected).toBe(false)
  }
)

it('does not mount a workshop when Settings was opened from another page', () => {
  fixture.state.previousViewBeforeSettings = 'tasks'
  const { container } = render(<WorkshopSettingsWorkspace activeView="settings" />)
  expect(container.childElementCount).toBe(0)
})
