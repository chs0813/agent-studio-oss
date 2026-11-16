import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearWorkshopN8nPointer,
  readWorkshopRunStages,
  saveWorkshopRunStages
} from './workshop-n8n-pointer'

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key)
  })
})

describe('workshop run stage outline', () => {
  it('restores the pipeline outline for a saved run and clears it with the run', () => {
    const stages = [
      { id: 'ingest', title: '原片入库' },
      {
        id: 'design-table',
        title: '设计表',
        approvalAfter: { id: 'design-approval', prompt: '确认设计表' }
      }
    ]
    saveWorkshopRunStages('easel', 'workspace', stages)
    expect(readWorkshopRunStages('easel', 'workspace')).toEqual(stages)
    expect(readWorkshopRunStages('easel', 'other')).toBeNull()
    clearWorkshopN8nPointer('easel', 'workspace')
    expect(readWorkshopRunStages('easel', 'workspace')).toBeNull()
  })

  it('ignores a malformed saved outline', () => {
    localStorage.setItem(
      `studio:workshop-n8n-stages:${JSON.stringify(['easel', 'workspace'])}`,
      '[{"id":""}]'
    )
    expect(readWorkshopRunStages('easel', 'workspace')).toBeNull()
  })
})
