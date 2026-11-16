import { redactRuntimeEvents } from './studio-runtime-event-store'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { projectStudioOperations } from './studio-operation-projection'
import { recordStudioOperations } from './studio-operation-events'
import { studioRuntimeOperationTarget } from '../../shared/studio-runtime-operation-ref'

it('records only original transitions with exact refs and keeps retained events without refs readable', () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-u5-events-'))
  const room = new RoomV2Runtime(directory, { messages: [], agents: [] })
  try {
    const events = room.repository.runtimeEvents
    const body = projectStudioOperations({
      automations: [{ id: 'auto', name: 'A', enabled: true, nextRunAt: 20 }],
      runs: [
        {
          id: 'run',
          automationId: 'auto',
          status: 'dispatch_failed',
          scheduledFor: 10,
          createdAt: 10,
          startedAt: null
        }
      ],
      tickets: [],
      readWorkflow: () => null,
      n8n: null
    })
    recordStudioOperations(events, body)
    recordStudioOperations(events, body)
    expect(events.list()).toHaveLength(1)
    const operation = events.list()[0]?.operation
    expect(operation).toEqual({
      kind: 'automation',
      automationId: 'auto',
      runId: 'run',
      hostId: 'local'
    })
    if (operation) {
      expect(studioRuntimeOperationTarget(operation)).toEqual(operation)
    }
    const latest = body.automationRuns[0]
    if (!latest) {
      throw new Error('fixture missing original run')
    }
    latest.status = 'completed'
    recordStudioOperations(events, body)
    expect(events.list()).toHaveLength(2)
    const retained = events.append({
      kind: 'quota',
      objectId: 'retained',
      state: 'wait',
      level: 'info'
    })
    expect(retained?.operation).toBeUndefined()
    expect(
      redactRuntimeEvents(events.list(), '2026-11-01').every(
        (event) => event.operation === undefined
      )
    ).toBe(true)
    expect(room.repository.listRooms()).toEqual([])
  } finally {
    room.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
