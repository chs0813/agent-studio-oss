import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { nextInspectionDelay, StudioRuntimeInspection } from './studio-runtime-inspection'
import { StudioRuntimeEventStore } from './studio-runtime-event-store'
import { openRoomV2Database } from '../room-v2/room-v2-database'
import { defaultStudioOpsParameters } from '../../shared/studio-runtime-events'

const now = Date.parse('2026-10-31T00:00:00Z')
const settings = defaultStudioOpsParameters()
const history = (...counts: number[]) =>
  counts.map((count, index) => ({
    count,
    at: new Date(now - index * 86_400_000).toISOString()
  }))
it('selects the three adaptive frequencies and honors explicit settings', () => {
  expect(nextInspectionDelay(history(3, 3, 2), settings, now)).toBe(4 * 3_600_000)
  expect(nextInspectionDelay(history(2, 3, 4), settings, now)).toBe(24 * 3_600_000)
  expect(nextInspectionDelay(history(0, 0, 0, 0, 0, 0, 0, 0), settings, now)).toBe(7 * 86_400_000)
  expect(nextInspectionDelay(history(0), settings, now)).toBe(24 * 3_600_000)
  expect(
    nextInspectionDelay(
      [],
      { ...settings, inspectionFrequency: 'four_hourly', frequentHours: 2 },
      now
    )
  ).toBe(2 * 3_600_000)
})
it('writes private JSON and Markdown, records completion and never opens tickets by default', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-inspection-'))
  const db = openRoomV2Database(':memory:')
  const events = new StudioRuntimeEventStore(db, () => now)
  const alert = events.append({
    kind: 'alert',
    objectId: 'private-session',
    state: 'active',
    reason: 'quota_paused',
    level: 'warn'
  })!
  const repair = vi.fn()
  let unavailable: string[] = []
  const inspection = new StudioRuntimeInspection({
    events,
    dataDir: directory,
    settings: () => settings,
    alerts: () => [alert],
    staleScopes: () => 1,
    unavailable: () => unavailable,
    repair,
    now: () => now
  })
  try {
    expect((await inspection.run(true))?.count).toBe(1)
    expect(await inspection.run()).toBeNull()
    const files = await readdir(join(directory, 'studio-inspections'))
    expect(files).toHaveLength(2)
    const json = await readFile(
      join(
        directory,
        'studio-inspections',
        files.find((name) => name.endsWith('.json'))!
      ),
      'utf8'
    )
    expect(json).not.toContain('private-session')
    expect(JSON.parse(json).staleScopes).toBe(1)
    expect(events.list({ kind: 'inspection' })).toHaveLength(1)
    expect(repair).not.toHaveBeenCalled()
    unavailable = ['hooks']
    expect(await inspection.run(true)).toMatchObject({
      count: 2,
      reason: 'data_unavailable',
      level: 'warn'
    })
  } finally {
    inspection.close()
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
})
