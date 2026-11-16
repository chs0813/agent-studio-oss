import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Numeric observations only; process arguments and unrelated rows never enter a receipt. */
export function createOwnedProcessMetrics({ pid, readTable, now = () => performance.now() }) {
  const startedAt = now()
  let previousAt = null
  let previousPhase = null
  let previousCpu = new Map()
  const observedPids = new Set()
  const samples = []
  return {
    samples,
    ownedPids: () => [...observedPids],
    async sample(phase) {
      const result = await readTable()
      if (result.code !== 0) {
        throw new Error('n8n_resource_process_table_failed')
      }
      const rows = result.stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line)
          if (!match) {
            throw new Error('n8n_resource_process_table_invalid')
          }
          const [days, clock] = match[4].includes('-') ? match[4].split('-') : ['0', match[4]]
          const seconds = clock
            .split(':')
            .map(Number)
            .reduce((sum, value) => sum * 60 + value, 0)
          return {
            pid: Number(match[1]),
            ppid: Number(match[2]),
            rssKiB: Number(match[3]),
            cpuMs: (Number(days) * 86400 + seconds) * 1000,
            sampler: /(?:^|\/)ps$/.test(match[5])
          }
        })
        .filter((row) => !row.sampler)
      const pids = new Set([pid])
      let previousSize
      do {
        previousSize = pids.size
        for (const row of rows) {
          if (pids.has(row.ppid)) {
            pids.add(row.pid)
          }
        }
      } while (pids.size !== previousSize)
      const owned = rows.filter((row) => pids.has(row.pid))
      for (const row of owned) {
        observedPids.add(row.pid)
      }
      const elapsedMs = Math.round(now() - startedAt)
      const cpuDeltaMs = owned.reduce(
        (sum, row) => sum + Math.max(0, row.cpuMs - (previousCpu.get(row.pid) ?? 0)),
        0
      )
      const sample = {
        phase,
        elapsedMs,
        processes: owned.length,
        rssKiB: owned.reduce((sum, row) => sum + row.rssKiB, 0),
        cpuMs: owned.reduce((sum, row) => sum + row.cpuMs, 0),
        intervalCpuPercent:
          previousAt !== null && previousPhase === phase && elapsedMs > previousAt
            ? Math.round((10000 * cpuDeltaMs) / (elapsedMs - previousAt)) / 100
            : null
      }
      previousAt = elapsedMs
      previousPhase = phase
      previousCpu = new Map(owned.map((row) => [row.pid, row.cpuMs]))
      samples.push(sample)
      return sample
    }
  }
}

export function summarizeProcessMetricPhases(samples) {
  const summary = {}
  for (const phase of new Set(samples.map((sample) => sample.phase))) {
    const selected = samples.filter((sample) => sample.phase === phase)
    const cpu = selected.flatMap((sample) =>
      sample.intervalCpuPercent === null ? [] : [sample.intervalCpuPercent]
    )
    summary[phase] = {
      samples: selected.length,
      sampledPeakProcesses: Math.max(...selected.map((sample) => sample.processes)),
      sampledPeakRssKiB: Math.max(...selected.map((sample) => sample.rssKiB)),
      meanIntervalCpuPercent: cpu.length
        ? Math.round((100 * cpu.reduce((sum, value) => sum + value, 0)) / cpu.length) / 100
        : null
    }
  }
  return summary
}

export function writeResourcePhase(phase) {
  const directory = process.env.ORCA_N8N_RESOURCE_RECEIPT_DIRECTORY
  if (directory) {
    writeFileSync(join(directory, 'resource-phase.json'), JSON.stringify({ phase }), {
      mode: 0o600
    })
  }
}

export function readResourcePhase(directory, fallback) {
  try {
    return (
      JSON.parse(readFileSync(join(directory, 'resource-phase.json'), 'utf8')).phase ?? fallback
    )
  } catch {
    return fallback
  }
}
