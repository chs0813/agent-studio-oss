import type { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_USAGE_COST_WEIGHTS } from '../../shared/session-usage-measurements'
const state = vi.hoisted((): { workers: EventEmitter[]; jobs: unknown[] } => ({
  workers: [],
  jobs: []
}))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Worker: class extends EventEmitter {
      unref = vi.fn()
      terminate = vi.fn(async () => 0)
      constructor(_path: string, options: { workerData: unknown }) {
        super()
        state.workers.push(this)
        state.jobs.push(options.workerData)
      }
    }
  }
})
import { SessionUsageService } from './session-usage-service'
afterEach(() => {
  state.workers.length = 0
  state.jobs.length = 0
})
const labels = [
  {
    agentId: 'a',
    agentName: 'Agent',
    system: 'claude',
    sessionId: 's',
    label: '群名',
    kind: 'room' as const,
    usage: null
  }
]
it('returns immediately with background progress, coalesces requests, and publishes validated numeric results', () => {
  const changed = vi.fn()
  const service = new SessionUsageService({ changed, codexRoots: [] })
  expect(service.read(labels, 'today', DEFAULT_USAGE_COST_WEIGHTS)).toMatchObject({
    scanning: true,
    rows: [{ usage: null }]
  })
  service.read(labels, 'today', DEFAULT_USAGE_COST_WEIGHTS)
  expect(state.workers).toHaveLength(1)
  expect(JSON.stringify(state.jobs)).not.toContain('群名')
  const usage = {
    calls: 1,
    averageContext: 10,
    input: 0,
    cacheRead: 10,
    cacheWrite: 0,
    output: 1,
    weightedCost: 6,
    misses: { compaction: 0, idle: 0, tools: 0, other: 0 }
  }
  state.workers[0].emit('message', {
    rows: [{ system: 'claude', sessionId: 's', today: usage, week: usage }],
    failed: false,
    privateDialogue: 'PRIVATE_WORKER_BODY'
  })
  state.workers[0].emit('exit', 0)
  expect(changed).toHaveBeenCalledOnce()
  expect(JSON.stringify(service.read(labels, 'today', DEFAULT_USAGE_COST_WEIGHTS))).not.toContain(
    'PRIVATE_WORKER_BODY'
  )
  expect(service.read(labels, 'today', { read: 2, write: 2, output: 5 })).toMatchObject({
    scanning: false,
    rows: [{ usage: { weightedCost: 25 } }]
  })
  expect(
    service
      .read(
        [...labels, { ...labels[0], agentId: 'other-agent' }],
        'today',
        DEFAULT_USAGE_COST_WEIGHTS
      )
      .rows.every((row) => row.usage === null)
  ).toBe(true)
  service.close()
})
it('reports worker failures as unavailable and throttles automatic retry without fabricating zero counts', () => {
  const service = new SessionUsageService({ changed: vi.fn(), codexRoots: [] })
  service.read(labels, '7d', DEFAULT_USAGE_COST_WEIGHTS)
  state.workers[0].emit('error', new Error('read_failed'))
  state.workers[0].emit('exit', 1)
  expect(service.read(labels, '7d', DEFAULT_USAGE_COST_WEIGHTS)).toMatchObject({
    failed: true,
    scanning: false,
    rows: [{ usage: null }]
  })
  expect(state.workers).toHaveLength(1)
  service.close()
})
