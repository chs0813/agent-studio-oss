import { z } from 'zod'
import type {
  OperationsDashboardSource,
  OperationsDashboardSources
} from '../../shared/operations-dashboard-sources'
import { readEvolveStats } from '../studio-knowledge/evolve-command-client'

const sourceTimestamp = z.iso.datetime({ offset: true })

async function readEvolveSource(): Promise<OperationsDashboardSource> {
  const source: OperationsDashboardSource = {
    name: 'Agent Evolve',
    url: 'http://127.0.0.1:8766/',
    sourceUpdatedAt: null,
    status: 'unreachable'
  }
  const response = await readEvolveStats()
  if (!response.ok) {
    return {
      ...source,
      status:
        response.error.code === 'invalid' || response.error.code === 'empty'
          ? 'invalid_response'
          : 'unreachable'
    }
  }
  const timestamp = sourceTimestamp.safeParse(response.result.as_of)
  return timestamp.success
    ? { ...source, sourceUpdatedAt: timestamp.data, status: 'available' }
    : { ...source, status: 'invalid_response' }
}

export async function getDashboardSources(): Promise<OperationsDashboardSources> {
  return {
    observedAt: new Date().toISOString(),
    evolve: await readEvolveSource()
  }
}
