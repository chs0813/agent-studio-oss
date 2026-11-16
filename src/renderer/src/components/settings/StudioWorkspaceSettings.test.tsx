// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/constants'
import { StudioWorkspaceSettings } from './StudioWorkspaceSettings'

const directory = {
  repos: [{ displayName: 'Remote repo', executionHostId: 'ssh:host-1', connectionId: 'host-1' }],
  folderWorkspaces: []
}
vi.mock('@/store', () => ({
  useAppStore: (selector: (state: typeof directory) => unknown) => selector(directory)
}))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

it('validates roots and edits or resets only the selected host without migrating registered paths', () => {
  const update = vi.fn()
  const settings = {
    ...getDefaultSettings('/tmp'),
    studioWorkspaceRoots: {
      local: '/old-local',
      'ssh:host-1': '/old-remote'
    }
  }
  render(<StudioWorkspaceSettings settings={settings} updateSettings={update} />)
  const input = screen.getByLabelText('Directory root')
  expect(input).toHaveProperty('value', '/old-local')
  fireEvent.change(input, { target: { value: 'relative' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save root' }))
  expect(update).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toBeTruthy()
  fireEvent.change(input, { target: { value: '/new-local' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save root' }))
  expect(update).toHaveBeenLastCalledWith({
    studioWorkspaceRoots: {
      local: '/new-local',
      'ssh:host-1': '/old-remote'
    }
  })
  fireEvent.click(screen.getByLabelText('Execution host'))
  fireEvent.click(screen.getByRole('option', { name: 'Remote repo · SSH' }))
  expect(input).toHaveProperty('value', '/old-remote')
  fireEvent.click(screen.getByRole('button', { name: 'Reset root' }))
  expect(update).toHaveBeenLastCalledWith({ studioWorkspaceRoots: { local: '/old-local' } })
})
