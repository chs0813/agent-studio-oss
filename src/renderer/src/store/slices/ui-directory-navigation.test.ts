import { expect, it } from 'vitest'
import { createUIStore } from './ui-slice-test-harness'

it('lets the global organization menu select the existing directory view before opening it', () => {
  const store = createUIStore()
  expect(store.getState().agentDirectoryView).toBe('list')
  store.getState().setAgentDirectoryView('graph')
  store.getState().openProjectExtension('agent-directory')
  expect(store.getState()).toMatchObject({
    activeView: 'terminal',
    activeProjectExtension: 'agent-directory',
    agentDirectoryView: 'graph'
  })
})

it('keeps the chosen directory view when switching areas without creating another registry', () => {
  const store = createUIStore()
  store.getState().setAgentDirectoryView('roles')
  store.getState().openProjectExtension('rooms')
  store.getState().openProjectExtension('agent-directory')
  expect(store.getState().agentDirectoryView).toBe('roles')
})

it('uses the same Room owner for group and discussion menus while direct Room links keep all modes visible', () => {
  const store = createUIStore()
  store.getState().openRoomDirectory('discussion')
  expect(store.getState()).toMatchObject({
    activeView: 'terminal',
    activeProjectExtension: 'rooms',
    roomDirectoryMode: 'discussion'
  })
  store.getState().openRoomDirectory('group')
  expect(store.getState().roomDirectoryMode).toBe('group')
  store.getState().openProjectExtension('rooms')
  expect(store.getState().roomDirectoryMode).toBeNull()
})

it('routes the legacy business action to the native Easel workbench', () => {
  const store = createUIStore()
  store.getState().openSuperFactoryPage()
  expect(store.getState()).toMatchObject({
    activeView: 'terminal',
    activeProjectExtension: 'studio-easel'
  })
  store.getState().closeSuperFactoryPage()
  expect(store.getState().activeProjectExtension).toBeNull()
})
