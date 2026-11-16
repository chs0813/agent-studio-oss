import { describe, expect, it } from 'vitest'
import { createUIStore } from './ui-slice-test-harness'

describe('closing a full page returns to the Studio surface it covered', () => {
  it('returns from Settings to the Room, not the bare workspace terminal', () => {
    const store = createUIStore()
    store.getState().openProjectExtension('rooms')
    store.getState().openSettingsPage()
    expect(store.getState()).toMatchObject({ activeView: 'settings', activeProjectExtension: null })
    store.getState().closeSettingsPage()
    expect(store.getState()).toMatchObject({
      activeView: 'terminal',
      activeProjectExtension: 'rooms'
    })
  })

  it('still returns to the bare workspace when that is where the page was opened', () => {
    const store = createUIStore()
    store.getState().openSettingsPage()
    store.getState().closeSettingsPage()
    expect(store.getState()).toMatchObject({ activeView: 'terminal', activeProjectExtension: null })
  })

  it('keeps the surface across a page opened from another page', () => {
    const store = createUIStore()
    store.getState().openProjectExtension('studio-dashboard')
    store.getState().openActivityPage()
    store.getState().openSettingsPage()
    store.getState().closeSettingsPage()
    expect(store.getState().activeView).toBe('activity')
    store.getState().closeActivityPage()
    expect(store.getState()).toMatchObject({
      activeView: 'terminal',
      activeProjectExtension: 'studio-dashboard'
    })
  })

  it('does not bring a surface back after the user chose another one while away', () => {
    const store = createUIStore()
    store.getState().openProjectExtension('rooms')
    store.getState().openSettingsPage()
    store.getState().openProjectExtension('agent-directory')
    store.getState().openSettingsPage()
    store.getState().closeSettingsPage()
    expect(store.getState().activeProjectExtension).toBe('agent-directory')
  })
})
