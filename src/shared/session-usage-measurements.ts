export type CacheMissReason = 'compaction' | 'idle' | 'tools' | 'other'
export type UsageCostWeights = { read: number; write: number; output: number }
export const DEFAULT_USAGE_COST_WEIGHTS: UsageCostWeights = { read: 0.1, write: 2, output: 5 }
export type SessionUsageMeasurement = {
  calls: number
  averageContext: number
  input: number
  cacheRead: number
  cacheWrite: number | null
  output: number
  weightedCost: number | null
  cacheMissEvents?: { timestamp: number; reason: CacheMissReason; cacheWrite: number }[]
  misses: Record<CacheMissReason, number> | null
}
export type UsageMeasurementRow = {
  agentId: string
  agentName: string
  system: string
  sessionId: string
  label: string
  kind: 'private' | 'room' | 'ticket'
  usage: SessionUsageMeasurement | null
}
export type UsageMeasurementSnapshot = {
  scannedAt: number | null
  scanning: boolean
  failed: boolean
  rows: UsageMeasurementRow[]
  unavailableSystems: string[]
}
