import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { studioCurrentRoomSource } from './studio-current-room-source'

it('rebinds original event subscriptions for null→ready→replacement→null without creating Rooms', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-u5-cold-'))
  let current: RoomV2Runtime | null = null
  const source = studioCurrentRoomSource(() => current)
  const changed = vi.fn()
  const close = source.subscribe((room) => room.repository.runtimeEvents.subscribe(changed))
  mkdirSync(join(directory, 'first'))
  mkdirSync(join(directory, 'second'))
  const first = new RoomV2Runtime(join(directory, 'first'), { messages: [], agents: [] })
  const second = new RoomV2Runtime(join(directory, 'second'), { messages: [], agents: [] })
  try {
    expect(source.read()).toBeNull()
    current = first
    expect(source.read()).toBe(first)
    first.repository.runtimeEvents.append({
      kind: 'quota',
      objectId: 'first',
      state: 'observed',
      level: 'info'
    })
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
    current = second
    expect(source.read()).toBe(second)
    first.repository.runtimeEvents.append({
      kind: 'quota',
      objectId: 'detached',
      state: 'observed',
      level: 'info'
    })
    expect(changed).toHaveBeenCalledOnce()
    second.repository.runtimeEvents.append({
      kind: 'quota',
      objectId: 'second',
      state: 'observed',
      level: 'info'
    })
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
    current = null
    expect(source.read()).toBeNull()
    second.repository.runtimeEvents.append({
      kind: 'quota',
      objectId: 'gone',
      state: 'observed',
      level: 'info'
    })
    expect(changed).toHaveBeenCalledTimes(2)
    expect(first.repository.listRooms()).toEqual([])
    expect(second.repository.listRooms()).toEqual([])
  } finally {
    close()
    first.close()
    second.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
