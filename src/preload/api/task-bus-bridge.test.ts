import { expect, it, vi } from 'vitest'
import { taskBusApi } from './task-bus-bridge'
import { ipcRenderer } from 'electron'
vi.mock('electron', () => ({ ipcRenderer: { invoke: vi.fn(async () => ({ tasks: [] })) } }))
it('keeps historical task/artifact reading without exposing standalone dispatch or prepare', async () => {
  expect('dispatch' in taskBusApi).toBe(false)
  expect('prepare' in taskBusApi).toBe(false)
  await taskBusApi.list()
  expect(ipcRenderer.invoke).toHaveBeenCalledWith('taskBus:list')
})
