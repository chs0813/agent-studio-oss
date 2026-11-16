import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createOwnedProcessMetrics,
  summarizeProcessMetricPhases
} from './n8n-owned-process-metrics.mjs'

test('counts owned descendants, excludes the sampler and unrelated processes', async () => {
  const metrics = createOwnedProcessMetrics({
    pid: 10,
    now: () => 100,
    readTable: async () => ({
      code: 0,
      stdout:
        '10 1 100 00:01 node\n11 10 200 00:02 Electron Helper (Renderer)\n12 11 300 00:03 node\n13 10 5 00:00 /bin/ps\n99 1 999 00:09 node'
    })
  })
  const sample = await metrics.sample('source-idle')
  assert.equal(sample.processes, 3)
  assert.equal(sample.rssKiB, 600)
  assert.equal(sample.cpuMs, 6000)
  assert.equal(sample.intervalCpuPercent, null)
  assert.deepEqual(metrics.ownedPids(), [10, 11, 12])
})

test('includes CPU consumed by a child spawned during the measured interval', async () => {
  let clock = 0
  let rows = '10 1 100 00:01 node'
  const metrics = createOwnedProcessMetrics({
    pid: 10,
    now: () => clock,
    readTable: async () => ({ code: 0, stdout: rows })
  })
  await metrics.sample('active')
  clock = 10000
  rows = '10 1 100 00:02 node\n11 10 200 00:03 node'
  const sample = await metrics.sample('active')
  assert.equal(sample.intervalCpuPercent, 40)
  clock = 20000
  rows = '10 1 100 00:03 node'
  assert.equal((await metrics.sample('active')).intervalCpuPercent, 10)
  assert.deepEqual(metrics.ownedPids(), [10, 11])
})

test('reads day/hour CPU clocks and refuses a failed process-table command', async () => {
  const metrics = createOwnedProcessMetrics({
    pid: 10,
    readTable: async () => ({ code: 0, stdout: '10 1 100 1-01:02:03.50 node' })
  })
  assert.equal((await metrics.sample('base')).cpuMs, 90123500)
  const failed = createOwnedProcessMetrics({
    pid: 10,
    readTable: async () => ({ code: 1, stdout: '' })
  })
  await assert.rejects(failed.sample('base'), /n8n_resource_process_table_failed/)
})

test('keeps phase summaries explicit about sampled peaks and missing CPU intervals', () => {
  const summary = summarizeProcessMetricPhases([
    { phase: 'base', processes: 1, rssKiB: 100, intervalCpuPercent: null },
    { phase: 'active', processes: 3, rssKiB: 300, intervalCpuPercent: 20 },
    { phase: 'active', processes: 2, rssKiB: 200, intervalCpuPercent: 10 }
  ])
  assert.equal(summary.base.meanIntervalCpuPercent, null)
  assert.equal(summary.active.sampledPeakRssKiB, 300)
  assert.equal(summary.active.sampledPeakProcesses, 3)
  assert.equal(summary.active.meanIntervalCpuPercent, 15)
})
