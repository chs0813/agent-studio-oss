import { afterEach, expect, it, vi } from 'vitest'
import { openRoomV2Database } from '../room-v2/room-v2-database'
import { StudioRuntimeEventStore } from './studio-runtime-event-store'
import { defaultStudioOpsParameters } from '../../shared/studio-runtime-events'

const db = openRoomV2Database(':memory:')
afterEach(() => {
  db.exec('DELETE FROM studio_runtime_events')
  vi.restoreAllMocks()
})

it('round-trips bounded optional model provenance beside legacy event records', () => {
  const events = new StudioRuntimeEventStore(db)
  events.append({ kind: 'inspection', objectId: 'legacy', state: 'healthy', level: 'info' })
  events.append({
    kind: 'inspection',
    objectId: 'model:session',
    state: 'model_selected',
    level: 'info',
    modelSelection: { system: 'claude', model: 'sonnet', source: 'manual' }
  })
  const reopened = new StudioRuntimeEventStore(db)
  expect(reopened.latest('inspection', 'legacy')?.modelSelection).toBeUndefined()
  expect(reopened.latest('inspection', 'model:session')?.modelSelection).toEqual({
    system: 'claude',
    model: 'sonnet',
    source: 'manual'
  })
})

it('records only transitions, retains order and excludes arbitrary data', () => {
  const events = new StudioRuntimeEventStore(db)
  events.append({ kind: 'delivery', objectId: 'd', state: 'working', level: 'info' })
  events.append({ kind: 'delivery', objectId: 'd', state: 'working', level: 'info' })
  events.append({
    kind: 'delivery',
    objectId: 'd',
    state: 'held',
    level: 'warn',
    reason: 'quota_exhausted'
  })
  expect(events.list().map((event) => event.state)).toEqual(['held', 'working'])
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(
    events.append({
      kind: 'delivery',
      objectId: 'd',
      state: 'failed',
      level: 'error',
      reason: 'private prompt text'
    })
  ).toBeNull()
})

it('rolls event records back with the owner transaction and fails open on diagnostic write failure', () => {
  const events = new StudioRuntimeEventStore(db)
  db.exec('BEGIN')
  events.append({ kind: 'delivery', objectId: 'd', state: 'working', level: 'info' })
  db.exec('ROLLBACK')
  expect(events.list()).toEqual([])
  db.exec(
    "CREATE TRIGGER fail_runtime_events BEFORE INSERT ON studio_runtime_events BEGIN SELECT RAISE(ABORT, 'test'); END"
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(
    events.append({ kind: 'delivery', objectId: 'd', state: 'working', level: 'info' })
  ).toBeNull()
  db.exec('DROP TRIGGER fail_runtime_events')
})

it('retains notification cooldown across owner restarts and anonymizes exports', () => {
  let now = Date.parse('2026-10-31T00:00:00Z')
  const events = new StudioRuntimeEventStore(db, () => now)
  expect(events.reserveNotification('quota:private-agent-id', 1800_000)).toBe(true)
  const reopened = new StudioRuntimeEventStore(db, () => now)
  expect(reopened.reserveNotification('quota:private-agent-id', 1800_000)).toBe(false)
  now += 1800_000
  expect(reopened.reserveNotification('quota:private-agent-id', 1800_000)).toBe(true)
  expect(JSON.stringify(reopened.diagnosticDay('2026-10-31'))).not.toContain('private-agent-id')
})

it('cleans by age and capacity, and reads the latest 500 within 50ms', () => {
  const now = Date.parse('2026-10-31T00:00:00Z')
  const events = new StudioRuntimeEventStore(db, () => now)
  db.exec('BEGIN')
  for (let i = 0; i < 1200; i++) {
    events.append({
      kind: 'queue',
      objectId: `q${i}`,
      state: 'failed',
      level: 'error',
      agentId: 'a',
      at: new Date(now - (i * 86_400_000) / 100).toISOString()
    })
  }
  db.exec('COMMIT')
  const started = performance.now()
  expect(events.list()).toHaveLength(500)
  const duration = performance.now() - started
  process.stdout.write(`Runtime event benchmark: 500 of 1200 rows in ${duration.toFixed(3)} ms\n`)
  expect(duration).toBeLessThan(50)
  events.cleanup({ ...defaultStudioOpsParameters(), eventLimit: 500, retentionDays: 2 })
  expect(events.list()).toHaveLength(201)
  expect(events.failures(new Date(now - 86_400_000).toISOString())).toEqual([
    { agentId: 'a', count: 101 }
  ])
})

it('reports notification history per object across reopen', () => {
  const first = new StudioRuntimeEventStore(db)
  expect(first.notificationHistory('pending:a')).toBeNull()
  expect(first.reserveNotification('pending:a', 0)).toBe(true)
  const reopened = new StudioRuntimeEventStore(db)
  expect(reopened.notificationHistory('pending:a')).toMatchObject({ count: 1 })
  expect(reopened.notificationHistory('pending:b')).toBeNull()
})
