// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { openN8nEditor } from './n8n-editor-navigation'

const initial = { ...useAppStore.getState() }
afterEach(() => {
  vi.restoreAllMocks()
  useAppStore.setState(initial, true)
})
describe('n8n editor browser navigation', () => {
  it('uses the existing browser owner and reveals the active workspace after successful creation', async () => {
    useAppStore.setState({ activeWorktreeId: 'workspace', activeView: 'workflow' })
    const owner = vi
      .spyOn(useAppStore.getState(), 'openBrowserProfileTabInActiveWorkspace')
      .mockResolvedValue(true)
    expect(await openN8nEditor('https://n8n.example/workflow/new')).toBe(true)
    expect(owner).toHaveBeenCalledWith('https://n8n.example/workflow/new', null)
    expect(useAppStore.getState().activeView).toBe('terminal')
  })
  it('preserves the workflow view when browser creation is refused', async () => {
    useAppStore.setState({ activeWorktreeId: 'workspace', activeView: 'workflow' })
    vi.spyOn(useAppStore.getState(), 'openBrowserProfileTabInActiveWorkspace').mockResolvedValue(
      false
    )
    expect(await openN8nEditor('https://n8n.example')).toBe(false)
    expect(useAppStore.getState().activeView).toBe('workflow')
  })
  it('does not replace a different workspace surface after a delayed remote creation', async () => {
    useAppStore.setState({ activeWorktreeId: 'original', activeView: 'workflow' })
    vi.spyOn(useAppStore.getState(), 'openBrowserProfileTabInActiveWorkspace').mockImplementation(
      async () => {
        useAppStore.setState({ activeWorktreeId: 'other', activeView: 'settings' })
        return true
      }
    )
    expect(await openN8nEditor('https://n8n.example')).toBe(true)
    expect(useAppStore.getState().activeView).toBe('settings')
  })
  it('preserves a newer view choice in the same workspace while remote creation is pending', async () => {
    useAppStore.setState({ activeWorktreeId: 'workspace', activeView: 'workflow' })
    vi.spyOn(useAppStore.getState(), 'openBrowserProfileTabInActiveWorkspace').mockImplementation(
      async () => {
        useAppStore.getState().openSettingsPage()
        return true
      }
    )
    expect(await openN8nEditor('https://n8n.example')).toBe(true)
    expect(useAppStore.getState().activeView).toBe('settings')
  })
})
