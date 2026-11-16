import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString('utf8')
  }
}))

import type { TaskBusRecord } from '../../shared/agent-studio/task-bus-types'
import { Store } from '../persistence'
import {
  isTaskBusDeliveryAuthority,
  verifyTaskBusDurableRecord
} from './task-bus-durable-authority'

const roots: string[] = []
const now = '2026-09-06T00:00:00.000Z'

function record(status: TaskBusRecord['status'] = 'running'): TaskBusRecord {
  return {
    schemaVersion: 1,
    taskId: 'task-1',
    runId: 'run-1',
    correlationId: 'correlation-1',
    idempotencyKey: 'idempotency-1',
    workspaceId: 'workspace-1',
    targetAgentId: 'agent-1',
    title: 'Durable task',
    status,
    updatedAt: now
  }
}

function storePath(): string {
  const root = mkdtempSync(join(tmpdir(), 'agent-studio-task-bus-durable-'))
  roots.push(root)
  return join(root, 'state.json')
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('Task Bus durable persistence authority', () => {
  it('commits an exact version and verifies it again after restart', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    const committed = await store.commitTaskBusRecord(record())
    expect(committed).toMatchObject({ durability: 'committed', recordVersion: 1 })
    expect(
      store.verifyDurableTaskBusRecord({
        taskId: 'task-1',
        runId: 'run-1',
        expectedVersion: committed.recordVersion,
        expectedDigest: committed.contentDigest
      })
    ).toMatchObject({ verified: true })

    const restarted = new Store({ dataFile: path })
    expect(
      restarted.verifyDurableTaskBusRecord({
        taskId: 'task-1',
        runId: 'run-1',
        expectedVersion: 1,
        expectedDigest: committed.contentDigest
      })
    ).toMatchObject({ verified: true })
  })

  it('does not return committed and locally restores only the exact failed version', async () => {
    const store = new Store({ dataFile: storePath() })
    const first = await store.commitTaskBusRecord(record())
    vi.spyOn(
      store as unknown as { writeToDiskSync(): void },
      'writeToDiskSync'
    ).mockImplementationOnce(() => {
      throw new Error('simulated_flush_failure')
    })

    await expect(
      store.commitTaskBusRecord({ ...record('completed'), updatedAt: '2026-09-06T00:01:00.000Z' })
    ).rejects.toThrow('simulated_flush_failure')
    expect(store.getTaskBusRecords()[0]).toMatchObject({
      status: 'running',
      durableAuthority: { recordVersion: first.recordVersion }
    })
    const retried = await store.commitTaskBusRecord({
      ...record('completed'),
      updatedAt: '2026-09-06T00:01:00.000Z'
    })
    expect(retried.recordVersion).toBe(2)
  })

  it('keeps legacy upsert compatible but strips stale durable authority on mutation', async () => {
    const store = new Store({ dataFile: storePath() })
    const committed = await store.commitTaskBusRecord(record())
    store.upsertTaskBusRecord({
      ...committed.record,
      status: 'completed',
      updatedAt: '2026-09-06T00:01:00.000Z'
    })
    expect(store.verifyDurableTaskBusRecord({ taskId: 'task-1', runId: 'run-1' })).toEqual({
      verified: false,
      reason: 'authority_missing'
    })
    store.flushOrThrow()
  })

  it('keeps the durable version high-water across legacy invalidation and restart', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    const first = await store.commitTaskBusRecord(record())
    store.upsertTaskBusRecord({
      ...first.record,
      status: 'completed',
      updatedAt: '2026-09-06T00:01:00.000Z'
    })
    store.flushOrThrow()

    const restarted = new Store({ dataFile: path })
    const second = await restarted.commitTaskBusRecord({
      ...record('completed'),
      updatedAt: '2026-09-06T00:02:00.000Z'
    })
    expect(second.recordVersion).toBe(2)

    const restartedAgain = new Store({ dataFile: path })
    expect(
      restartedAgain.verifyDurableTaskBusRecord({
        taskId: 'task-1',
        runId: 'run-1',
        expectedVersion: 2
      })
    ).toMatchObject({ verified: true })
  })

  it('backfills high-water from a pre-high-water durable record before legacy invalidation', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    const first = await store.commitTaskBusRecord(record())
    const legacyState = JSON.parse(readFileSync(path, 'utf8'))
    delete legacyState.taskBusRecordVersionHighWater
    writeFileSync(path, JSON.stringify(legacyState))

    const legacyStore = new Store({ dataFile: path })
    legacyStore.upsertTaskBusRecord({
      ...first.record,
      status: 'completed',
      updatedAt: '2026-09-06T00:01:00.000Z'
    })
    legacyStore.flushOrThrow()

    const restarted = new Store({ dataFile: path })
    const second = await restarted.commitTaskBusRecord({
      ...record('completed'),
      updatedAt: '2026-09-06T00:02:00.000Z'
    })
    expect(second.recordVersion).toBe(2)
  })

  it('serializes concurrent versions and prevents an older async snapshot from overwriting commit', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    store.upsertTaskBusRecord(record('queued'))
    const staleWrite = (
      store as unknown as { writeToDiskAsync(): Promise<void> }
    ).writeToDiskAsync()
    const [first, second] = await Promise.all([
      store.commitTaskBusRecord(record('running')),
      store.commitTaskBusRecord({ ...record('completed'), updatedAt: '2026-09-06T00:02:00.000Z' })
    ])
    await staleWrite
    expect([first.recordVersion, second.recordVersion]).toEqual([1, 2])

    const restarted = new Store({ dataFile: path })
    expect(restarted.getTaskBusRecords()[0]).toMatchObject({
      status: 'completed',
      durableAuthority: { recordVersion: 2 }
    })
    expect(
      restarted.verifyDurableTaskBusRecord({ taskId: 'task-1', runId: 'run-1', expectedVersion: 1 })
    ).toEqual({ verified: false, reason: 'version_mismatch' })
  })

  it('preserves a legacy durable version after retention eviction and restart', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    const first = await store.commitTaskBusRecord(record())
    const legacyState = JSON.parse(readFileSync(path, 'utf8'))
    delete legacyState.taskBusRecordVersionHighWater
    legacyState.taskBusRecords = [
      first.record,
      ...Array.from({ length: 999 }, (_, index) => ({
        ...record('completed'),
        taskId: `retained-${index}`,
        idempotencyKey: `retained-key-${index}`
      }))
    ]
    writeFileSync(path, JSON.stringify(legacyState))

    const legacyStore = new Store({ dataFile: path })
    legacyStore.upsertTaskBusRecord({
      ...record(),
      taskId: 'new-task',
      idempotencyKey: 'new-key'
    })
    expect(legacyStore.getTaskBusRecords().some((entry) => entry.taskId === 'task-1')).toBe(false)
    legacyStore.flushOrThrow()

    const restarted = new Store({ dataFile: path })
    expect((await restarted.commitTaskBusRecord(record())).recordVersion).toBe(2)
  })

  it('restores the evicted record when a full-ledger commit fails', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    await store.commitTaskBusRecord(record())
    const state = JSON.parse(readFileSync(path, 'utf8'))
    state.taskBusRecords.push(
      ...Array.from({ length: 999 }, (_, index) => ({
        ...record('completed'),
        taskId: `retained-${index}`,
        idempotencyKey: `retained-key-${index}`
      }))
    )
    writeFileSync(path, JSON.stringify(state))
    const fullStore = new Store({ dataFile: path })
    const before = fullStore.getTaskBusRecords()
    vi.spyOn(
      fullStore as unknown as { writeToDiskSync(): void },
      'writeToDiskSync'
    ).mockImplementationOnce(() => {
      throw new Error('simulated_full_ledger_flush_failure')
    })
    const candidate = { ...record(), taskId: 'new-task', idempotencyKey: 'new-key' }

    await expect(fullStore.commitTaskBusRecord(candidate)).rejects.toThrow(
      'simulated_full_ledger_flush_failure'
    )
    expect(fullStore.getTaskBusRecords()).toEqual(before)
    fullStore.flushOrThrow()
    const restarted = new Store({ dataFile: path })
    expect(restarted.getTaskBusRecords()).toEqual(before)
    expect((await restarted.commitTaskBusRecord(candidate)).recordVersion).toBe(1)
  })

  it('fails closed on restarted digest corruption, exact identity mismatch, and non-delivery states', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    const committed = await store.commitTaskBusRecord(record())
    expect(
      verifyTaskBusDurableRecord({
        record: committed.record,
        taskId: 'other-task',
        runId: 'run-1'
      })
    ).toEqual({ verified: false, reason: 'identity_mismatch' })
    expect(isTaskBusDeliveryAuthority(record('queued'))).toBe(false)
    expect(isTaskBusDeliveryAuthority(record('leased'))).toBe(false)

    const state = JSON.parse(readFileSync(path, 'utf8'))
    state.taskBusRecords[0].status = 'completed'
    writeFileSync(path, JSON.stringify(state))
    const restarted = new Store({ dataFile: path })
    expect(restarted.verifyDurableTaskBusRecord({ taskId: 'task-1', runId: 'run-1' })).toEqual({
      verified: false,
      reason: 'digest_mismatch'
    })
  })

  it('detects a whole-snapshot rollback only when an independent version is supplied', async () => {
    const path = storePath()
    const store = new Store({ dataFile: path })
    await store.commitTaskBusRecord(record())
    const versionOneSnapshot = readFileSync(path, 'utf8')
    const second = await store.commitTaskBusRecord({
      ...record('completed'),
      updatedAt: '2026-09-06T00:03:00.000Z'
    })
    writeFileSync(path, versionOneSnapshot)

    const restarted = new Store({ dataFile: path })
    expect(
      restarted.verifyDurableTaskBusRecord({ taskId: 'task-1', runId: 'run-1' })
    ).toMatchObject({ verified: true })
    expect(
      restarted.verifyDurableTaskBusRecord({
        taskId: 'task-1',
        runId: 'run-1',
        expectedVersion: second.recordVersion
      })
    ).toEqual({ verified: false, reason: 'version_mismatch' })
  })
})
