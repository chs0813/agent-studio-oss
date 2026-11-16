import { startSpan } from '../observability/tracer'

const listeners = new Set<(provider: string, count: number) => void>()
export function subscribeStudioQuotaRecovered(
  listener: (provider: string, count: number) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
/** The runtime event owner handles durable notification deduplication and delivery. */
export function reportStudioQuotaRecovered(provider: string, count: number): void {
  startSpan('studio.quota_recovered', {
    kind: 'internal',
    attributes: { agent: provider, resumed_count: count }
  }).end()
  for (const listener of listeners) {
    try {
      listener(provider, count)
    } catch {
      console.error('[studio] quota recovery event unavailable')
    }
  }
}
export function reportStudioQuotaRecoveryFailure(provider: string): void {
  startSpan('studio.quota_recovery_failed', {
    kind: 'internal',
    attributes: { agent: provider }
  }).end()
}
